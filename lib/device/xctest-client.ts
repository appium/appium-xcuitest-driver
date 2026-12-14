import type {StringRecord} from '@appium/types';

import type {RunXCTestResult} from '../commands/types.js';
import {supportsApiLevel18} from '../utils/index.js';
import type {RemoteXPCFacade} from './remote-xpc/index.js';
import {runXCTestViaRemoteXPC, listXCTestBundlesViaRemoteXPC} from './xctest-remotexpc.js';

const XCTEST_REAL_DEVICE_MSG =
  'This XCTest operation is only supported on real devices running iOS/tvOS 18 or newer with the ' +
  'appium-ios-remotexpc package.';

/** The part of the driver that the XCTest client reads. */
export interface XCTestDriver {
  readonly device: {readonly udid: string};
  readonly opts: {readonly platformVersion?: string | null};
  readonly remoteXPCFacade: RemoteXPCFacade;
  isRealDevice(): boolean;
  mobileInstallApp(app: string): Promise<void>;
}

interface XCTestClientDeps {
  udid: string;
  isRealDevice: boolean;
  platformVersion?: string | null;
  remoteXPCFacade: RemoteXPCFacade;
  installApp: (app: string) => Promise<void>;
}

interface RunXCTestOptions {
  testRunnerBundleId: string;
  appUnderTestBundleId: string;
  xcTestBundleId: string;
  args?: string[];
  testType?: 'app' | 'ui' | 'logic';
  env?: StringRecord;
  timeout?: number;
}

export class XCTestClient {
  private constructor(private readonly deps: XCTestClientDeps) {}

  static fromDriver(driver: XCTestDriver): XCTestClient {
    return new XCTestClient({
      udid: driver.device.udid,
      isRealDevice: driver.isRealDevice(),
      platformVersion: driver.opts.platformVersion,
      remoteXPCFacade: driver.remoteXPCFacade,
      installApp: async (app) => await driver.mobileInstallApp(app),
    });
  }

  async run({
    testRunnerBundleId,
    appUnderTestBundleId,
    xcTestBundleId,
    args = [],
    testType = 'ui',
    env,
    timeout = 360000,
  }: RunXCTestOptions): Promise<RunXCTestResult> {
    this.assertRealDeviceRemoteXpc();
    if (testType === 'logic') {
      throw new Error('Logic XCTests on real devices are not supported.');
    }
    return await runXCTestViaRemoteXPC(
      this.deps.udid,
      testRunnerBundleId,
      appUnderTestBundleId,
      xcTestBundleId,
      this.deps.remoteXPCFacade,
      testType,
      args,
      env,
      timeout,
    );
  }

  /**
   * Installs an XCTest bundle as `mobile: installApp` installs an app: the bundle is copied to the
   * device before the installation proxy installs it from there.
   *
   * @param xctestApp - Path or URL of the bundle, as `mobile: installXCTestBundle` accepts it
   */
  async installBundle(xctestApp: string): Promise<void> {
    this.assertRealDeviceRemoteXpc();
    if (xctestApp.endsWith('.xctest')) {
      throw new Error('Bare .xctest bundles cannot be installed; provide the runner .app or .ipa that contains it.');
    }
    await this.deps.remoteXPCFacade.assertTunnelTier('XCTest');
    await this.deps.installApp(xctestApp);
  }

  async listBundles(): Promise<string[]> {
    this.assertRealDeviceRemoteXpc();
    return await listXCTestBundlesViaRemoteXPC(this.deps.udid, this.deps.remoteXPCFacade);
  }

  private assertRealDeviceRemoteXpc(): void {
    if (!this.deps.isRealDevice || !supportsApiLevel18(this.deps.platformVersion)) {
      throw new Error(XCTEST_REAL_DEVICE_MSG);
    }
  }
}
