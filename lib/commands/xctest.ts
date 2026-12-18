import type {StringRecord} from '@appium/types';
import {errors} from 'appium/driver.js';
import {logger} from 'appium/support.js';

import {XCTestClient} from '../device/xctest-client.js';
import type {XCUITestDriver} from '../driver.js';
import type {RunXCTestResult} from './types.js';

declare module '../driver.js' {
  interface XCUITestDriver {
    mobileRunXCTest(...args: Parameters<typeof mobileRunXCTest>): ReturnType<typeof mobileRunXCTest>;
    mobileInstallXCTestBundle(
      ...args: Parameters<typeof mobileInstallXCTestBundle>
    ): ReturnType<typeof mobileInstallXCTestBundle>;
    mobileListXCTestBundles(
      ...args: Parameters<typeof mobileListXCTestBundles>
    ): ReturnType<typeof mobileListXCTestBundles>;
  }
}

const XCTEST_TIMEOUT = 360000; // 6 minute timeout

const xctestLog = logger.getLogger('XCTest');

/**
 * Run a native XCTest script.
 *
 * Supported only on **real devices** running **iOS/tvOS 18+** with a RemoteXPC tunnel (**appium-ios-remotexpc**)
 * package installed. UI and app test types use RemoteXPC. Logic tests are not supported. This API does
 * not run XCTest bundles on simulators.
 *
 * @param testRunnerBundleId - Test app bundle (e.g.: `io.appium.XCTesterAppUITests.xctrunner`)
 * @param appUnderTestBundleId - App-under-test bundle
 * @param xcTestBundleId - XCTest bundle ID
 * @param args - Launch arguments to start the test with (see [reference documentation](https://developer.apple.com/documentation/xctest/xcuiapplication/1500477-launcharguments))
 * @param testType - XC test type
 * @param env - Environment variables passed to test
 * @param timeout - Timeout (in ms) for session completion
 * @returns The array of test results
 * @throws {Error} Error thrown if XCTest execution fails
 */
export async function mobileRunXCTest(
  this: XCUITestDriver,
  testRunnerBundleId: string,
  appUnderTestBundleId: string,
  xcTestBundleId: string,
  args: string[] = [],
  testType: 'app' | 'ui' | 'logic' = 'ui',
  env?: StringRecord,
  timeout = XCTEST_TIMEOUT,
): Promise<RunXCTestResult> {
  return await XCTestClient.fromDriver(this).run({
    testRunnerBundleId,
    appUnderTestBundleId,
    xcTestBundleId,
    args,
    testType,
    env,
    timeout,
  });
}

/**
 * Installs an XCTest bundle to the device under test, as `mobile: installApp` installs an app.
 *
 * Supported only on real devices running iOS/tvOS 18+ with a RemoteXPC tunnel. Use the runner `.app` or `.ipa`:
 * a bare `.xctest` bundle cannot be installed, as it lives in the `PlugIns/` folder of the runner app.
 *
 * @param xctestApp - Local path of a `.app` or `.ipa` bundle or of a `.zip` archive with one of them, or URL of
 * an `.ipa` or of a `.zip` archive with an `.ipa`
 */
export async function mobileInstallXCTestBundle(this: XCUITestDriver, xctestApp: string): Promise<void> {
  if (typeof xctestApp !== 'string') {
    throw new errors.InvalidArgumentError(
      `'xctestApp' is a required parameter for 'installXCTestBundle' and ` +
        `must be a string. Found '${String(xctestApp)}'`,
    );
  }
  xctestLog.info(`Installing bundle '${xctestApp}'`);
  XCTestClient.fromDriver(this).assertRealDeviceRemoteXpc();
  if (isBareXCTestBundle(xctestApp)) {
    throw new Error('Bare .xctest bundles cannot be installed; provide the runner .app or .ipa that contains it.');
  }
  await this.remoteXPCFacade.assertTunnelTier('XCTest');
  await this.mobileInstallApp(xctestApp);
}

/**
 * List XCTest bundles that are installed on the device.
 *
 * Supported only on real devices running iOS/tvOS 18+ with a RemoteXPC tunnel. An installed app is listed as a test
 * runner when its bundle identifier ends with `.xctrunner`, as Xcode names a runner app.
 *
 * @returns Bundle identifiers of the test runner apps (e.g.: `io.appium.XCTesterAppUITests.xctrunner`)
 */
export async function mobileListXCTestBundles(this: XCUITestDriver): Promise<string[]> {
  return await XCTestClient.fromDriver(this).listBundles();
}

/**
 * Whether the path or URL names a bare `.xctest` bundle. The extension is matched case-insensitively,
 * trailing slashes are ignored, and only the path of an http(s) URL is checked, so not its query.
 * `mobile: installApp` does not check the extension, so a bundle that passes here reaches the install.
 */
function isBareXCTestBundle(xctestApp: string): boolean {
  let bundlePath = xctestApp;
  try {
    const url = new URL(xctestApp);
    if (['http:', 'https:'].includes(url.protocol)) {
      bundlePath = url.pathname;
    }
  } catch {
    // Not a URL, but a local path
  }
  const trimmedPath = bundlePath.replace(/[/\\]+$/, '');
  return trimmedPath.toLowerCase().endsWith('.xctest');
}
