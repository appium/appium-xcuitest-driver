import type {AppiumLogger} from '@appium/types';

import type {XCUITestDriverOpts} from '../desired-caps.js';

/** The part of the driver that the simulator and real device management functions use as `this`. */
export interface DeviceDriver {
  readonly log: AppiumLogger;
  readonly opts: XCUITestDriverOpts;
  readonly device: unknown;
}
