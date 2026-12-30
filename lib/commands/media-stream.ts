import type {Simulator} from 'appium-ios-simulator';
import {errors} from 'appium/driver.js';

import {
  DEFAULT_BATCH_MS,
  DEFAULT_IDLE_HEARTBEAT_MS,
  MAX_BATCH_MS,
  MAX_BITRATE,
  MAX_DISPLAY_ID,
  MAX_FPS,
  MAX_IDLE_HEARTBEAT_MS,
  MAX_KEYFRAME_INTERVAL_MS,
  MEDIA_STREAM_MODULE,
  MEDIA_UNITS_EVENT,
  MIN_IDLE_HEARTBEAT_MS,
  MIN_KEYFRAME_INTERVAL_MS,
  MIN_SIMULATOR_XCODE_MAJOR,
} from '../device/media-stream/constants.js';
import {DeviceMediaSource, isDeviceStreamingSupported} from '../device/media-stream/device-source.js';
import {describeMissingH264Encoder, loadMediaProxy} from '../device/media-stream/media-proxy.js';
import {SimulatorMediaSource} from '../device/media-stream/simulator-source.js';
import {MediaStream} from '../device/media-stream/stream.js';
import type {
  MediaKind,
  MediaSource,
  MediaStreamCapabilities,
  MediaStreamInfo,
  StartMediaStreamOpts,
  VideoCodec,
} from '../device/media-stream/types.js';
import type {XCUITestDriver} from '../driver.js';
import {supportsApiLevel27} from '../utils/index.js';
import {BIDI_EVENT_NAME} from './bidi/constants.js';

declare module '../driver.js' {
  interface XCUITestDriver {
    mobileStartMediaStream(
      ...args: Parameters<typeof mobileStartMediaStream>
    ): ReturnType<typeof mobileStartMediaStream>;
    mobileStopMediaStream(...args: Parameters<typeof mobileStopMediaStream>): ReturnType<typeof mobileStopMediaStream>;
    mobileGetMediaStreamCapabilities(
      ...args: Parameters<typeof mobileGetMediaStreamCapabilities>
    ): ReturnType<typeof mobileGetMediaStreamCapabilities>;
  }
}

/**
 * Starts streaming the screen as `appium:mediaStream.*` BiDi events.
 * Subscribe to `appium:mediaStream` before calling this.
 * Simulators (Xcode 26+) encode the units themselves. Real devices (iOS/tvOS 27+, RemoteXPC tunnel) are
 * captured as HEVC and transcoded to H.264 (with AAC audio) or MJPEG by `@appium/media-proxy`; HEVC is not available there yet.
 *
 * @param kind 'video' (H.264/HEVC, optionally with AAC audio) or 'jpeg'.
 * @param codec Video codec, 'h264' by default.
 * @param fps Maximum frames per second.
 * @param bitrate Video bitrate in bits per second.
 * @param quality JPEG quality, 0-100.
 * @param scale JPEG scale in percent, 1-100.
 * @param audio Whether to add an AAC audio track (video only).
 * @param displayId The display to stream, the primary one by default.
 * @param batchMs Units batching window for video/audio. 40 by default.
 * @param idleHeartbeatMs Re-send the last JPEG after this idle time. 1000 by default, 0 disables.
 * @param keyFrameIntervalMs Video only: ask the encoder for a keyframe once the last one sent is older than
 * this, also on a static screen. Disabled by default and with 0.
 */
export async function mobileStartMediaStream(
  this: XCUITestDriver,
  kind: MediaKind,
  codec?: VideoCodec,
  fps?: number,
  bitrate?: number,
  quality?: number,
  scale?: number,
  audio?: boolean,
  displayId?: string,
  batchMs: number = DEFAULT_BATCH_MS,
  idleHeartbeatMs: number = DEFAULT_IDLE_HEARTBEAT_MS,
  keyFrameIntervalMs?: number,
): Promise<MediaStreamInfo> {
  const opts: StartMediaStreamOpts = {
    kind,
    codec,
    fps,
    bitrate,
    quality,
    scale,
    audio,
    displayId,
    batchMs,
    idleHeartbeatMs,
    keyFrameIntervalMs,
  };
  validateOpts(opts);
  if (
    !this.isSimulator() &&
    displayId !== undefined &&
    !(/^\d{1,10}$/.test(displayId) && Number(displayId) <= MAX_DISPLAY_ID)
  ) {
    throw new errors.InvalidArgumentError(`'displayId' must be a numeric display id, got '${displayId}'`);
  }
  const caps = await getCapabilities(this);
  if (!caps.supported) {
    throw new errors.InvalidArgumentError(`Media streaming is not available: ${caps.reason?.message}`);
  }
  if (!caps.kinds.includes(kind)) {
    throw new errors.InvalidArgumentError(
      `Kind '${kind}' is not available for ${caps.source} streaming${caps.reason ? `: ${caps.reason.message}` : ''}`,
    );
  }
  if (kind === 'video' && !caps.codecs.includes(codec ?? 'h264')) {
    throw new errors.InvalidArgumentError(
      `Codec '${codec ?? 'h264'}' is not available for ${caps.source} streaming, use one of: ${caps.codecs.join(', ')}`,
    );
  }
  if (audio && !caps.audio) {
    throw new errors.InvalidArgumentError(`Audio is not available for ${caps.source} streaming yet`);
  }
  const source: MediaSource = this.isSimulator()
    ? new SimulatorMediaSource(this.device as Simulator, opts)
    : new DeviceMediaSource(this.remoteXPCFacade, opts, this.log);

  const streams = (this._mediaStreams ??= new Map());
  // Only streams that are still running stay here; ended ids move to `_endedMediaStreams`.
  // Stopping a device capture stops everything streaming on the device, so streams must not overlap (a
  // stream that is still tearing down is still registered)
  if (!this.isSimulator() && streams.size > 0) {
    throw new errors.InvalidArgumentError(
      'A real device runs one media stream at a time, stop the running one first and retry',
    );
  }
  if ([...streams.values()].some((s) => s.kind === kind && !s.isStopped)) {
    throw new errors.InvalidArgumentError(`A ${kind} media stream is already running in this session`);
  }

  // No await between the check above and the registration below, or concurrent starts could both pass
  let handedOut = false;
  const stream = new MediaStream(source, opts, {
    emit: (event) => {
      if (hasSubscribers(this, event.method)) {
        this.eventEmitter.emit(BIDI_EVENT_NAME, event);
      }
    },
    emitter: this.eventEmitter,
    hasSubscribers: () => hasSubscribers(this, MEDIA_UNITS_EVENT),
    log: this.log,
    onEnded: (id) => {
      // Only ids the client received need to stay known for a late stop
      if (this._mediaStreams?.delete(id) && handedOut) {
        (this._endedMediaStreams ??= new Set()).add(id);
      }
    },
  });
  streams.set(stream.streamId, stream);
  try {
    const info = await stream.start();
    handedOut = true;
    return info;
  } catch (e) {
    // Stay registered until the teardown is done: it stops the whole device, so nothing may start meanwhile
    await stream.stop('failed to start');
    throw e instanceof TypeError || e instanceof RangeError ? new errors.InvalidArgumentError(e.message) : e;
  }
}

/** Stops a media stream started by `mobile: startMediaStream`. Stopping an ended stream is a no-op. */
export async function mobileStopMediaStream(this: XCUITestDriver, streamId: string): Promise<void> {
  const stream = this._mediaStreams?.get(streamId);
  if (!stream) {
    if (this._endedMediaStreams?.has(streamId)) {
      return;
    }
    throw new errors.InvalidArgumentError(`Unknown media stream id '${streamId}'`);
  }
  await stream.stop();
}

/** Reports whether media streaming works for the current session, and which kinds/codecs it offers. */
export async function mobileGetMediaStreamCapabilities(this: XCUITestDriver): Promise<MediaStreamCapabilities> {
  return await getCapabilities(this);
}

async function getCapabilities(driver: XCUITestDriver): Promise<MediaStreamCapabilities> {
  if (!driver.isSimulator()) {
    return await getDeviceCapabilities(driver);
  }
  const base = {
    source: 'simulator' as const,
    kinds: ['video', 'jpeg'] as MediaKind[],
    codecs: ['h264', 'hevc'] as VideoCodec[],
    audio: true,
  };
  const major = driver.xcodeVersion?.major;
  if (major !== undefined && major < MIN_SIMULATOR_XCODE_MAJOR) {
    return unsupported(base.source, {
      code: 'xcode_too_old',
      message: `Simulator media streaming requires Xcode ${MIN_SIMULATOR_XCODE_MAJOR}+, found ${major}`,
    });
  }
  return {...base, supported: true};
}

async function getDeviceCapabilities(driver: XCUITestDriver): Promise<MediaStreamCapabilities> {
  const source = 'device' as const;
  if (!supportsApiLevel27(driver.opts.platformVersion)) {
    return unsupported(source, {
      code: 'os_too_old',
      message: `Real device media streaming requires iOS/tvOS 27+, found ${driver.opts.platformVersion}`,
    });
  }
  if (!(await driver.remoteXPCFacade.isTunnelTier())) {
    return unsupported(source, {
      code: 'tunnel_required',
      message: 'Real device media streaming requires a RemoteXPC tunnel',
    });
  }
  try {
    if (!(await isDeviceStreamingSupported(driver.remoteXPCFacade))) {
      return unsupported(source, {
        code: 'device_streaming_unsupported',
        message: 'The device does not support media streaming (requires iOS/tvOS 27+)',
      });
    }
  } catch (e) {
    return unsupported(source, {
      code: 'device_unreachable',
      message: `Cannot ask the device whether it supports media streaming: ${(e as Error).message}`,
    });
  }
  let noH264: string | undefined;
  try {
    noH264 = describeMissingH264Encoder(await loadMediaProxy());
  } catch (e) {
    return unsupported(source, {code: 'media_proxy_unavailable', message: (e as Error).message});
  }
  if (noH264) {
    // Still usable as JPEG; the reason says what H.264 (and the audio that rides on it) needs
    return {
      supported: true,
      source,
      kinds: ['jpeg'],
      codecs: [],
      audio: false,
      reason: {code: 'h264_encoder_unavailable', message: noH264},
    };
  }
  // media-proxy encodes H.264 only; the device's AAC-ELD audio is transcoded to AAC-LC
  return {supported: true, source, kinds: ['video', 'jpeg'], codecs: ['h264'], audio: true};
}

function unsupported(
  source: MediaStreamCapabilities['source'],
  reason: NonNullable<MediaStreamCapabilities['reason']>,
): MediaStreamCapabilities {
  return {supported: false, reason, source, kinds: [], codecs: [], audio: false};
}

/** Stops all streams of the session; used on session deletion. */
export async function stopAllMediaStreams(this: XCUITestDriver): Promise<void> {
  await Promise.all(
    [...(this._mediaStreams ?? [])].map(async ([id, stream]) => {
      try {
        await stream.stop('session ended');
      } catch (err) {
        this.log.warn(`Cannot stop media stream ${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
  );
  this._mediaStreams = undefined;
  this._endedMediaStreams = undefined;
}

function hasSubscribers(driver: XCUITestDriver, method: string): boolean {
  return [method, MEDIA_STREAM_MODULE].some((e) => (driver.bidiEventSubs[e]?.length ?? 0) > 0);
}

function validateOpts({
  kind,
  codec,
  fps,
  bitrate,
  quality,
  scale,
  audio,
  batchMs,
  idleHeartbeatMs,
  keyFrameIntervalMs,
}: StartMediaStreamOpts): void {
  if (kind !== 'video' && kind !== 'jpeg') {
    throw new errors.InvalidArgumentError(`'kind' must be either 'video' or 'jpeg', got '${String(kind)}'`);
  }
  const wrongKind = kind === 'video' ? {quality, scale} : {codec, bitrate, audio, keyFrameIntervalMs};
  const offending = Object.entries(wrongKind).filter(([, v]) => v !== undefined);
  if (offending.length) {
    throw new errors.InvalidArgumentError(
      `${offending.map(([k]) => `'${k}'`).join(', ')} not supported for kind '${kind}'`,
    );
  }
  if (codec !== undefined && codec !== 'h264' && codec !== 'hevc') {
    throw new errors.InvalidArgumentError(`'codec' must be either 'h264' or 'hevc', got '${String(codec)}'`);
  }
  if (audio !== undefined && typeof audio !== 'boolean') {
    throw new errors.InvalidArgumentError(`'audio' must be a boolean, got '${String(audio)}'`);
  }
  const ranges: [string, number | undefined, number, number][] = [
    ['fps', fps, 1, MAX_FPS],
    ['bitrate', bitrate, 1, MAX_BITRATE],
    ['quality', quality, 0, 100],
    ['scale', scale, 1, 100],
  ];
  for (const [name, value, min, max] of ranges) {
    if (value !== undefined && !(Number.isFinite(value) && value >= min && value <= max)) {
      throw new errors.InvalidArgumentError(
        `'${name}' must be a number ${max === Infinity ? `>= ${min}` : `between ${min} and ${max}`}, got '${String(value)}'`,
      );
    }
  }
  if (!Number.isInteger(batchMs) || batchMs < 0 || batchMs > MAX_BATCH_MS) {
    throw new errors.InvalidArgumentError(
      `'batchMs' must be an integer between 0 and ${MAX_BATCH_MS}, got '${String(batchMs)}'`,
    );
  }
  if (
    !Number.isInteger(idleHeartbeatMs) ||
    (idleHeartbeatMs !== 0 && (idleHeartbeatMs < MIN_IDLE_HEARTBEAT_MS || idleHeartbeatMs > MAX_IDLE_HEARTBEAT_MS))
  ) {
    throw new errors.InvalidArgumentError(
      `'idleHeartbeatMs' must be 0 or an integer between ${MIN_IDLE_HEARTBEAT_MS} and ${MAX_IDLE_HEARTBEAT_MS}, got '${String(idleHeartbeatMs)}'`,
    );
  }
  if (
    keyFrameIntervalMs !== undefined &&
    keyFrameIntervalMs !== 0 &&
    !(
      Number.isInteger(keyFrameIntervalMs) &&
      keyFrameIntervalMs >= MIN_KEYFRAME_INTERVAL_MS &&
      keyFrameIntervalMs <= MAX_KEYFRAME_INTERVAL_MS
    )
  ) {
    throw new errors.InvalidArgumentError(
      `'keyFrameIntervalMs' must be 0 or an integer between ${MIN_KEYFRAME_INTERVAL_MS} and ${MAX_KEYFRAME_INTERVAL_MS}, got '${String(keyFrameIntervalMs)}'`,
    );
  }
}
