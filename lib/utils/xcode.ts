import * as xcode from 'appium-xcode';
import type {XcodeVersion} from 'appium-xcode';

import {log} from '../logger.js';

/** Returns installed Xcode version or throws a descriptive error. */
export async function getAndCheckXcodeVersion(): Promise<XcodeVersion> {
  try {
    return await xcode.getVersion(true);
  } catch (err: any) {
    throw log.errorWithException(`Could not determine Xcode version: ${err.message}`);
  }
}

/** Returns the maximum available iOS SDK version or throws a descriptive error. */
export async function getAndCheckIosSdkVersion(): Promise<string | null> {
  try {
    return await xcode.getMaxIOSSDK();
  } catch (err: any) {
    // appium-xcode memoizes the rejected promise too, so one slow cold-start `xcrun` call would
    // otherwise fail every later session of the server process
    xcode.getMaxIOSSDK.cache.clear();
    throw log.errorWithException(`Could not determine iOS SDK version: ${err.message}`);
  }
}
