import type {BidiEventMap} from '@appium/types';

/**
 * The BiDi events that the driver emits itself, see `DriverStatic.newBidiEvents`.
 * `log.entryAdded` is the only one that is not in the `appium:` namespace.
 */
export const bidiEventMap: BidiEventMap = {
  log: {entryAdded: {}},
  'appium:xcuitest': {contextUpdated: {}, networkMonitor: {}, systemMonitor: {}},
  'appium:mediaStream': {started: {}, formatChanged: {}, units: {}, ended: {}},
};
