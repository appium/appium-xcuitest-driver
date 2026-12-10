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
/**
 * The bytes that start the delimiter of the next part right after a frame. The delimiter starts
 * with a line break, and WebDriverAgent sends one more line break before it. Two dashes alone are
 * not enough, because they can follow an end-of-image marker inside a frame.
 */
const NEXT_PART_PREFIXES = [Buffer.from('\r\n--'), Buffer.from('\r\n\r\n--')];
const NEXT_PART_LOOKAHEAD = Math.max(...NEXT_PART_PREFIXES.map((prefix) => prefix.length));
const CONTENT_LENGTH_RE = /Content-Length:\s*(\d+)/gi;
/** How much of the bytes between two frames to keep while the next frame has not started yet. */
const MAX_PENDING_BYTES = 4096;
/** The largest frame to accept, so that a bogus `Content-Length` cannot exhaust the memory. */
const MAX_FRAME_LENGTH = 64 * 1024 * 1024;

/**
 * Extracts individual JPEG frames out of a multipart MJPEG-over-HTTP byte stream.
 *
 * A frame starts at the JPEG start-of-image marker that follows the `Content-Length` header of its
 * part, and is `Content-Length` bytes long. An end-of-image marker ends it earlier only when the
 * delimiter of the next part follows the marker, which is what a declared length that is too large
 * looks like. A frame like that is emitted only once the delimiter arrives, because until then the
 * parser cannot tell whether more bytes of the frame follow. WebDriverAgent sends exact lengths,
 * so its frames are emitted as soon as their last byte arrives. An end-of-image marker inside the
 * frame, such as the one of an embedded EXIF thumbnail, does not end it. A part without a
 * `Content-Length`, or with one above {@link MAX_FRAME_LENGTH}, is skipped.
 * The stream may be split anywhere: a header or a marker can span two chunks, and one chunk can
 * hold several frames.
 */
export class MjpegFrameParser extends Transform {
  /** The bytes after the last frame that may hold the start of the next part. */
  private pending: Buffer = Buffer.alloc(0);
  /** The `Content-Length` of the next part, kept when its header is dropped from `pending`. */
  private nextLength: number | undefined;
  private frame: Buffer | null = null;
  private bytesWritten = 0;
  /** Where to look for an end-of-image marker that could end the current frame early. */
  private eoiSearchFrom = 0;
  private hasWarnedAboutLength = false;

  /* eslint-disable promise/prefer-await-to-callbacks -- Transform._transform is callback-based */
  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    let rest = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    this.pending = Buffer.alloc(0);
    while (rest.length) {
      if (this.frame) {
        rest = this.readFrame(rest);
        continue;
      }
      const start = rest.indexOf(JPEG_SOI);
      const length = findContentLength(start < 0 ? rest : rest.subarray(0, start)) ?? this.nextLength;
      if (start < 0) {
        // The headers of the next part, or its start-of-image marker, may continue in the next chunk
        this.nextLength = length;
        this.pending = Buffer.from(rest.subarray(Math.max(0, rest.length - MAX_PENDING_BYTES)));
        break;
      }
      this.nextLength = undefined;
      if (!length || length > MAX_FRAME_LENGTH) {
        if (length && !this.hasWarnedAboutLength) {
          log.warn(`Skipping MJPEG frames longer than ${MAX_FRAME_LENGTH} bytes. Got Content-Length: ${length}`);
          this.hasWarnedAboutLength = true;
        }
        // A marker without a usable part header before it does not start a frame
        rest = rest.subarray(start + JPEG_SOI.length);
        continue;
      }
      // Only the bytes written to the frame are ever emitted, so it need not be zero-filled
      this.frame = Buffer.allocUnsafe(length);
      this.eoiSearchFrom = JPEG_SOI.length;
      rest = this.readFrame(rest.subarray(start));
    }
    callback();
  }
  /* eslint-enable promise/prefer-await-to-callbacks */

  /**
   * Copies the bytes of the current frame from the start of `data`, and emits the frame once it is
   * complete. Returns the bytes that follow the frame.
   */
  private readFrame(data: Buffer): Buffer {
    const frame = this.frame as Buffer;
    const copied = data.copy(frame, this.bytesWritten, 0, frame.length - this.bytesWritten);
    this.bytesWritten += copied;
    const after = data.subarray(copied);
    const end = this.findEarlyEnd(after);
    if (end === null) {
      // The frame is full, but only the next chunk tells whether its last bytes start the next part
      this.pending = Buffer.from(after);
      return Buffer.alloc(0);
    }
    if (end !== undefined) {
      // The bytes after the end-of-image marker belong to the next part
      const next = Buffer.concat([frame.subarray(end, this.bytesWritten), after]);
      this.emitFrame(end);
      return next;
    }
    if (this.bytesWritten === frame.length) {
      this.emitFrame(frame.length);
    }
    return after;
  }

  /**
   * Returns where the current frame ends if an end-of-image marker that the delimiter of the next
   * part follows comes before its declared length, or `null` if the frame is full and the bytes
   * after it, `after`, end before that can be told.
   */
  private findEarlyEnd(after: Buffer): number | null | undefined {
    const frame = this.frame as Buffer;
    const received = frame.subarray(0, this.bytesWritten);
    const isFull = this.bytesWritten === frame.length;
    let eoi = received.indexOf(JPEG_EOI, this.eoiSearchFrom);
    while (eoi > -1) {
      const end = eoi + JPEG_EOI.length;
      if (end === frame.length) {
        // The marker ends the frame at its declared length
        break;
      }
      // A length that is too large by less than the delimiter puts the delimiter partly after the frame
      const tail = Buffer.concat([
        received.subarray(end, end + NEXT_PART_LOOKAHEAD),
        isFull ? after.subarray(0, NEXT_PART_LOOKAHEAD) : Buffer.alloc(0),
      ]);
      const startsNextPart = isNextPartAt(tail, 0);
      if (startsNextPart === undefined) {
        if (isFull) {
          return null;
        }
        // Look at this marker again once more bytes arrive
        this.eoiSearchFrom = eoi;
        return undefined;
      }
      if (startsNextPart) {
        return end;
      }
      eoi = received.indexOf(JPEG_EOI, eoi + 1);
    }
    // A marker can start at the last byte and end in the next chunk
    this.eoiSearchFrom = Math.max(this.eoiSearchFrom, received.length - (JPEG_EOI.length - 1));
    return undefined;
  }

  private emitFrame(length: number): void {
    const frame = this.frame as Buffer;
    // A frame that ends before its declared length is copied, so that it does not keep the larger
    // buffer alive
    this.push(length === frame.length ? frame : Buffer.from(frame.subarray(0, length)));
    this.frame = null;
    this.bytesWritten = 0;
  }
}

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

/** The length declared by the last `Content-Length` header in `headers`, if any. */
function findContentLength(headers: Buffer): number | undefined {
  const match = [...headers.toString('latin1').matchAll(CONTENT_LENGTH_RE)].at(-1);
  return match ? Number(match[1]) : undefined;
}

/**
 * Whether the delimiter of the next part starts at `pos` of `data`, or `undefined` if `data` ends
 * before that can be told.
 */
function isNextPartAt(data: Buffer, pos: number): boolean | undefined {
  for (const prefix of NEXT_PART_PREFIXES) {
    const head = data.subarray(pos, pos + prefix.length);
    if (head.equals(prefix)) {
      return true;
    }
    if (head.length < prefix.length && head.equals(prefix.subarray(0, head.length))) {
      return undefined;
    }
  }
  return false;
}

function noop(): void {}
