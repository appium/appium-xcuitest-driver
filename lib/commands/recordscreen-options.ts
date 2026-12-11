import type {StartRecordingScreenOptions, StopRecordingScreenOptions} from './types.js';

/**
 * Optional execute-script keys for `mobile: startScreenRecording`, in Appium flattened-arg order.
 * Keep in sync with `lib/execute-method-map.ts` (`mobile: startScreenRecording` optional keys).
 */
export const START_SCREEN_RECORDING_EXECUTE_OPTIONALS = [
  'videoType',
  'videoQuality',
  'videoFps',
  'videoFilters',
  'videoScale',
  'pixelFormat',
  'forceRestart',
  'timeLimit',
  'hardwareAcceleration',
  'remotePath',
  'user',
  'pass',
  'headers',
  'fileFieldName',
  'formFields',
  'method',
] as const satisfies ReadonlyArray<keyof StartRecordingScreenOptions>;

/**
 * Optional execute-script keys for `mobile: stopScreenRecording`, in Appium flattened-arg order.
 * Keep in sync with `lib/execute-method-map.ts` (`mobile: stopScreenRecording` optional keys).
 */
export const STOP_SCREEN_RECORDING_EXECUTE_OPTIONALS = [
  'remotePath',
  'user',
  'pass',
  'headers',
  'fileFieldName',
  'formFields',
  'method',
] as const satisfies ReadonlyArray<keyof StopRecordingScreenOptions>;
