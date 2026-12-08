import {Transform, Writable, type Readable, type TransformCallback, type WritableOptions} from 'node:stream';

import {logger} from 'appium/support.js';
import axios from 'axios';

import type {XCUITestDriver} from '../../driver.js';
import {requireSharp} from '../../utils/index.js';

const log = logger.getLogger('MJPEG');

const DEFAULT_SERVER_TIMEOUT_MS = 10000;
const DEFAULT_MJPEG_SERVER_PORT = 9100;
const JPEG_SOI = Buffer.from([0xff, 0xd8]);
const JPEG_EOI = Buffer.from([0xff, 0xd9]);
const CONTENT_LENGTH_RE = /Content-Length:\s*(\d+)/gi;
/** How much of the bytes between two frames to keep while the next frame has not started yet. */
const MAX_PENDING_BYTES = 4096;

/**
 * Extracts individual JPEG frames out of a multipart MJPEG-over-HTTP byte stream.
 *
 * A frame starts at the JPEG start-of-image marker that follows the `Content-Length` header of its
 * part, and ends at its end-of-image marker or after `Content-Length` bytes, whichever comes first.
 * The stream may be split anywhere: a header or a marker can span two chunks, and one chunk can
 * hold several frames.
 */
export class MjpegFrameParser extends Transform {
  /** The bytes after the last frame that may hold the start of the next part. */
  private pending: Buffer = Buffer.alloc(0);
  private frame: Buffer | null = null;
  private bytesWritten = 0;

  /* eslint-disable promise/prefer-await-to-callbacks -- Transform._transform is callback-based */
  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    const data = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    this.pending = Buffer.alloc(0);
    let pos = 0;
    while (pos < data.length) {
      if (this.frame) {
        pos = this.readFrame(data, pos);
        continue;
      }
      const start = data.indexOf(JPEG_SOI, pos);
      if (start < 0) {
        // The headers of the next part, or its start-of-image marker, may continue in the next chunk
        this.pending = Buffer.from(data.subarray(Math.max(pos, data.length - MAX_PENDING_BYTES)));
        break;
      }
      const length = findContentLength(data.subarray(pos, start));
      if (!length) {
        // A marker without a part header before it does not start a frame
        pos = start + JPEG_SOI.length;
        continue;
      }
      this.frame = Buffer.alloc(length);
      this.bytesWritten = 0;
      pos = this.readFrame(data, start);
    }
    callback();
  }
  /* eslint-enable promise/prefer-await-to-callbacks */

  /**
   * Copies the bytes of the current frame from `data`, starting at `pos`, and emits the frame once it
   * is complete. Returns the position after the bytes it copied.
   */
  private readFrame(data: Buffer, pos: number): number {
    const frame = this.frame as Buffer;
    const available = Math.min(frame.length - this.bytesWritten, data.length - pos);
    let end = -1;
    if (this.bytesWritten > 0 && frame[this.bytesWritten - 1] === JPEG_EOI[0] && data[pos] === JPEG_EOI[1]) {
      // The end-of-image marker spans the previous chunk and this one
      end = pos + 1;
    } else {
      const searchFrom = this.bytesWritten > 0 ? pos : pos + JPEG_SOI.length;
      const eoi = data.subarray(0, pos + available).indexOf(JPEG_EOI, searchFrom);
      if (eoi > -1) {
        end = eoi + JPEG_EOI.length;
      }
    }
    const copyEnd = end > -1 ? end : pos + available;
    this.bytesWritten += data.copy(frame, this.bytesWritten, pos, copyEnd);
    if (end > -1 || this.bytesWritten === frame.length) {
      this.emitFrame();
    }
    return copyEnd;
  }

  private emitFrame(): void {
    if (this.frame) {
      // Only push what was actually copied: the frame is allocated to its `Content-Length` up front,
      // so pushing it as-is would leak trailing zero bytes when the frame ends earlier.
      this.push(this.frame.subarray(0, this.bytesWritten));
    }
    this.frame = null;
    this.bytesWritten = 0;
  }
}

/** The length declared by the last `Content-Length` header in `headers`, if any. */
function findContentLength(headers: Buffer): number | undefined {
  const match = [...headers.toString('latin1').matchAll(CONTENT_LENGTH_RE)].at(-1);
  return match ? Number(match[1]) : undefined;
}

const noop = () => {};

/**
 * Connects to an MJPEG-over-HTTP stream and keeps track of the last JPEG frame received,
 * so that it can be used as a cheap, low-latency screenshot source.
 */
export class MJpegStream extends Writable {
  readonly errorHandler: (err: Error) => void;
  readonly url: string;
  private updateCount = 0;
  private lastChunk: Buffer | null = null;
  private registerStartSuccess: (() => void) | null = null;
  private registerStartFailure: ((err: Error) => void) | null = null;
  private responseStream: Readable | null = null;
  private consumer: MjpegFrameParser | null = null;

  /**
   * @param mJpegUrl - URL of the MJPEG-over-HTTP stream
   * @param errorHandler - additional function that will be called in the case of any errors
   * @param options - Options to pass to the Writable constructor
   */
  constructor(mJpegUrl: string, errorHandler: (err: Error) => void = noop, options: WritableOptions = {}) {
    super(options);
    this.errorHandler = errorHandler;
    this.url = mJpegUrl;
    this.clear();
  }

  get lastChunkBase64(): string | null {
    const lastChunk = this.lastChunk;
    return lastChunk && lastChunk.length > 0 ? lastChunk.toString('base64') : null;
  }

  async lastChunkPNG(fixOrientation = false): Promise<Buffer | null> {
    const chunk = this.lastChunk;
    if (!chunk || chunk.length === 0) {
      return null;
    }
    try {
      const sharp = await requireSharp();
      const image = sharp(chunk);
      if (fixOrientation) {
        image.autoOrient();
      }
      return await image.png().toBuffer();
    } catch (err: any) {
      log.warn(`Cannot convert MJPEG chunk to PNG: ${err.message}`);
      return null;
    }
  }

  async lastChunkPNGBase64(fixOrientation = false): Promise<string | null> {
    const png = await this.lastChunkPNG(fixOrientation);
    return png ? png.toString('base64') : null;
  }

  clear(): void {
    this.registerStartSuccess = null;
    this.registerStartFailure = null;
    this.responseStream = null;
    this.consumer = null;
    this.lastChunk = null;
    this.updateCount = 0;
  }

  async start(serverTimeout = DEFAULT_SERVER_TIMEOUT_MS): Promise<void> {
    this.stop();

    this.consumer = new MjpegFrameParser();
    const url = this.url;
    // Bound only the connect phase with an abort signal; axios's own `timeout` option would
    // otherwise keep ticking for the whole request lifetime and race with the "first frame"
    // watchdog below, since both would share the same deadline.
    const connectController = new AbortController();
    const connectTimeoutId = setTimeout(() => connectController.abort(), serverTimeout);
    try {
      try {
        this.responseStream = (
          await axios({
            url,
            responseType: 'stream',
            signal: connectController.signal,
          })
        ).data as Readable;
      } catch (e) {
        let message: string;
        if (e && typeof e === 'object' && 'response' in e) {
          message = JSON.stringify((e as {response: unknown}).response);
        } else if (e instanceof Error) {
          message = e.message;
        } else {
          message = String(e);
        }
        throw new Error(`Cannot connect to the MJPEG stream at ${url}. Original error: ${message}`, {
          cause: e,
        });
      }
    } finally {
      clearTimeout(connectTimeoutId);
    }

    const onErr = (err: Error) => {
      this.lastChunk = null;
      log.error(`Error getting MJPEG screenshot chunk: ${err.message}`);
      this.errorHandler(err);
      this.registerStartFailure?.(err);
    };
    const onClose = () => {
      log.debug(`The connection to MJPEG server at ${url} has been closed`);
      this.lastChunk = null;
      // No-op if start() has already resolved; only rejects a still-pending start().
      this.registerStartFailure?.(
        new Error(`The connection to the MJPEG stream at ${url} has been closed before any frame was received`),
      );
    };

    let timeoutId: NodeJS.Timeout | undefined;
    const startPromise = new Promise<void>((resolve, reject) => {
      this.registerStartSuccess = resolve;
      this.registerStartFailure = reject;
      timeoutId = setTimeout(
        () => reject(new Error(`Waited ${serverTimeout}ms but the MJPEG server never sent any images`)),
        serverTimeout,
      );
    });

    (this.responseStream as Readable & {pipe<T extends Writable>(dest: T): T})
      .once('close', onClose)
      .on('error', onErr)
      .pipe(this.consumer)
      .pipe(this);

    try {
      await startPromise;
    } catch (err) {
      // Do not leak the underlying HTTP connection/pipes if we never reached a usable state.
      this.stop();
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  stop(): void {
    if (this.consumer) {
      this.consumer.unpipe(this);
    }
    if (this.responseStream) {
      if (this.consumer) {
        this.responseStream.unpipe(this.consumer);
      }
      this.responseStream.destroy();
    }
    this.clear();
  }

  /* eslint-disable promise/prefer-await-to-callbacks -- Writable._write is callback-based */
  override _write(chunk: Buffer | string, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    this.lastChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.updateCount++;
    if (this.registerStartSuccess) {
      this.registerStartSuccess();
      this.registerStartSuccess = null;
    }
    callback();
  }
  /* eslint-enable promise/prefer-await-to-callbacks */
}

/**
 * Forwards the device's MJPEG broadcast port and starts reading the MJPEG stream
 * if `mjpegScreenshotUrl` was requested.
 */
export async function handleMjpegOptions(driver: XCUITestDriver): Promise<void> {
  await allocateMjpegServerPort(driver);
  // turn on mjpeg stream reading if requested
  if (driver.opts.mjpegScreenshotUrl) {
    driver.log.info(`Starting MJPEG stream reading URL: '${driver.opts.mjpegScreenshotUrl}'`);
    driver.mjpegStream = new MJpegStream(driver.opts.mjpegScreenshotUrl);
    await driver.mjpegStream.start();
  }
}

/**
 * Forwards the device's MJPEG broadcast port to the local port of the same number.
 */
export async function allocateMjpegServerPort(driver: XCUITestDriver): Promise<void> {
  const mjpegServerPort = Number(driver.opts.mjpegServerPort || DEFAULT_MJPEG_SERVER_PORT);
  driver.log.debug(`Forwarding MJPEG server port ${mjpegServerPort} to local port ${mjpegServerPort}`);
  try {
    await driver.deviceConnectionsFactory.requestConnection(driver.opts.udid, mjpegServerPort, {
      devicePort: mjpegServerPort,
      usePortForwarding: driver.isRealDevice(),
      remoteXPCFacade: driver.isRealDevice() ? driver.remoteXPCFacade : null,
    });
  } catch (error) {
    if (driver.opts.mjpegServerPort === undefined) {
      driver.log.warn(
        `Cannot forward the device port ${DEFAULT_MJPEG_SERVER_PORT} to the local port ${DEFAULT_MJPEG_SERVER_PORT}. ` +
          `Certain features, like MJPEG-based screen recording, will be unavailable during this session. ` +
          `Try to customize the value of 'mjpegServerPort' capability as a possible solution`,
      );
    } else {
      driver.log.debug((error as Error).stack);
      throw new Error(
        `Cannot ensure MJPEG broadcast functionality by forwarding the local port ${mjpegServerPort} ` +
          `requested by the 'mjpegServerPort' capability to the device port ${mjpegServerPort}. ` +
          `Original error: ${String(error)}`,
        {cause: error},
      );
    }
  }
}
