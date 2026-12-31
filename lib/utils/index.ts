import {util} from 'appium/support.js';

export const {escapeRegExp, isEmpty, isPlainObject, memoize, truncateString} = util;
export {assignDefaults, capitalize, mergeDeep, toErrorMessage, upperFirst} from './lang.js';
export {hasElementId, hasWebElementId} from './element.js';
export {cropBase64Image, requireSharp} from './image.js';
export {limitTimeoutMs, TimeoutError, withTimeout} from './async.js';
export {getAndCheckIosSdkVersion, getAndCheckXcodeVersion} from './xcode.js';
export {FfmpegFiltergraphValidator} from './ffmpeg-filtergraph.js';
export {
  emptyFolder,
  isFolder,
  isLinkTo,
  isSameItem,
  isSymlink,
  resolveRealPath,
  resolveWithinRoot,
} from './file-system.js';
export {isConditionUnmetError, withoutImplicitWait} from './implicit-wait.js';
export {
  toApiLevelRequirementText,
  isTvOs,
  isWatchOs,
  normalizePlatformName,
  normalizePlatformVersion,
  supportsApiLevel17,
  supportsApiLevel18,
  supportsApiLevel27,
} from './platform.js';
export {
  ATOM_WAIT_TIMEOUT_MS,
  createJSCookie,
  getAtomWaitTimeoutMs,
  getScriptTimeoutMs,
  prepareInputValue,
} from './web.js';
