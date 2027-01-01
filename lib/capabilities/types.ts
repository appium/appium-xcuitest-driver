import type {DriverOpts, W3CDriverCaps} from '@appium/types';

import type {XCUITestDriverConstraints} from './constraints.js';

/** Driver options. Constraints cannot describe the type of `otherApps`. */
export type XCUITestDriverOpts = DriverOpts<XCUITestDriverConstraints> & {otherApps?: string | string[]};
/** Capabilities of a W3C session request */
export type W3CXCUITestDriverCaps = W3CDriverCaps<XCUITestDriverConstraints>;
