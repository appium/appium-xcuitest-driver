import assert from 'node:assert/strict';
import {describe, it, afterEach} from 'node:test';

import sinon from 'sinon';

import {
  assertWdaHostPlatformSupported,
  assertWdaHostSessionCapsSupported,
  createWdaHostOps,
  isStrictHostUtilityMode,
} from '../../../lib/device/wda-host-ops.js';

function withPlatform(platform: NodeJS.Platform, fn: () => void): void {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', {value: platform});
  try {
    fn();
  } finally {
    if (original) {
      Object.defineProperty(process, 'platform', original);
    }
  }
}

async function withPlatformAsync(platform: NodeJS.Platform, fn: () => Promise<void>): Promise<void> {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', {value: platform});
  try {
    await fn();
  } finally {
    if (original) {
      Object.defineProperty(process, 'platform', original);
    }
  }
}

describe('wda host ops', function () {
  afterEach(function () {
    sinon.restore();
  });

  describe('assertWdaHostPlatformSupported', function () {
    it('identifies strict non-macOS host utility modes', function () {
      assert.strictEqual(isStrictHostUtilityMode({webDriverAgentUrl: 'http://127.0.0.1:8100'}, 'linux'), true);
      assert.strictEqual(isStrictHostUtilityMode({usePreinstalledWDA: true}, 'win32'), true);
      assert.strictEqual(isStrictHostUtilityMode({usePreinstalledWDA: true}, 'darwin'), false);
    });

    it('rejects non-macOS sessions before device discovery if they need Xcode', function () {
      assert.throws(() => assertWdaHostSessionCapsSupported({}, 'linux'), /requires macOS/);
    });

    it('rejects non-macOS strict sessions without explicit udid', function () {
      assert.throws(
        () => assertWdaHostSessionCapsSupported({usePreinstalledWDA: true, platformVersion: '18.0'}, 'linux'),
        /explicit real-device 'appium:udid'/,
      );
      assert.throws(
        () => assertWdaHostSessionCapsSupported({webDriverAgentUrl: 'http://127.0.0.1:8100', udid: 'auto'}, 'linux'),
        /explicit real-device 'appium:udid'/,
      );
    });

    it('rejects non-macOS preinstalled WDA sessions without platformVersion', function () {
      assert.throws(
        () => assertWdaHostSessionCapsSupported({usePreinstalledWDA: true, udid: 'device-1'}, 'linux'),
        /requires 'appium:platformVersion'/,
      );
    });

    it('allows externally managed WDA on non-macOS hosts', function () {
      withPlatform('linux', () => {
        assertWdaHostPlatformSupported({
          opts: {webDriverAgentUrl: 'http://127.0.0.1:8100', udid: 'device-1'},
        } as any);
      });
    });

    it('rejects simulator sessions on non-macOS hosts', function () {
      withPlatform('linux', () => {
        assert.throws(
          () =>
            assertWdaHostPlatformSupported({
              opts: {usePreinstalledWDA: true, platformVersion: '18.0', udid: 'device-1'},
              isRealDevice: () => false,
            } as any),
          /simulator sessions require macOS/,
        );
      });
    });

    it('rejects default real-device WDA startup on non-macOS hosts', function () {
      withPlatform('win32', () => {
        assert.throws(
          () =>
            assertWdaHostPlatformSupported({
              opts: {platformVersion: '18.0', udid: 'device-1'},
              isRealDevice: () => true,
            } as any),
          /requires macOS/,
        );
      });
    });

    it('rejects Xcode-only capabilities with non-macOS preinstalled WDA startup', function () {
      withPlatform('linux', () => {
        assert.throws(
          () =>
            assertWdaHostPlatformSupported({
              opts: {
                platformVersion: '18.0',
                udid: 'device-1',
                usePreinstalledWDA: true,
                usePrebuiltWDA: true,
              },
              isRealDevice: () => true,
            } as any),
          /usePrebuiltWDA/,
        );
      });
    });

    it('allows RemoteXPC-eligible preinstalled WDA startup on non-macOS hosts', function () {
      withPlatform('linux', () => {
        assertWdaHostPlatformSupported({
          opts: {platformVersion: '18.0', udid: 'device-1', usePreinstalledWDA: true},
          isRealDevice: () => true,
          remoteXPCFacade: {eligible: true},
        } as any);
      });
    });
  });

  describe('createWdaHostOps', function () {
    it('delegates simulator preinstalled launch and terminate to Simulator APIs', async function () {
      const launchApp = sinon.stub().resolves();
      const terminateApp = sinon.stub().resolves();
      const driver = {
        device: {
          launchApp,
          terminateApp,
        },
      } as any;

      const hostOps = createWdaHostOps(driver);
      await hostOps.simulator?.launchPreinstalled({
        udid: 'sim-1',
        bundleId: 'io.appium.wda.xctrunner',
        env: {USE_PORT: 8100},
        wdaRemotePort: 8100,
        timeoutMs: 60000,
      });
      await hostOps.simulator?.terminate({
        udid: 'sim-1',
        bundleId: 'io.appium.wda.xctrunner',
      });

      assert.strictEqual(launchApp.calledOnceWith('io.appium.wda.xctrunner'), true);
      assert.deepStrictEqual(launchApp.firstCall.args[1], {
        environment: {USE_PORT: '8100'},
        terminateExisting: true,
        activateSuspended: true,
      });
      assert.strictEqual(terminateApp.calledOnceWith('io.appium.wda.xctrunner'), true);
    });

    it('fails a simulator preinstalled launch that does not finish within the timeout', async function () {
      const clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      const driver = {device: {launchApp: sinon.stub().returns(new Promise(() => {}))}} as any;

      const launch = createWdaHostOps(driver).simulator?.launchPreinstalled({
        udid: 'sim-1',
        bundleId: 'io.appium.wda.xctrunner',
        env: {USE_PORT: 8100},
        wdaRemotePort: 8100,
        timeoutMs: 60000,
      }) as Promise<void>;
      const rejection = assert.rejects(launch, /did not launch within 60000ms/);
      await clock.tickAsync(60000);

      await rejection;
    });

    it('does not fail a launch at once for a timeout which setTimeout cannot hold', async function () {
      const clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      const launchApp = sinon.stub().returns(new Promise((resolve) => setTimeout(resolve, 1000)));
      const driver = {device: {launchApp}} as any;

      const launch = createWdaHostOps(driver).simulator?.launchPreinstalled({
        udid: 'sim-1',
        bundleId: 'io.appium.wda.xctrunner',
        env: {USE_PORT: 8100},
        wdaRemotePort: 8100,
        timeoutMs: 3000000000,
      }) as Promise<void>;
      const resolution = assert.doesNotReject(launch);
      await clock.tickAsync(1000);

      await resolution;
    });

    it('fails a simulator terminate that does not finish', async function () {
      const clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
      const driver = {device: {terminateApp: sinon.stub().returns(new Promise(() => {}))}} as any;

      const terminate = createWdaHostOps(driver).simulator?.terminate({
        udid: 'sim-1',
        bundleId: 'io.appium.wda.xctrunner',
      }) as Promise<void>;
      const rejection = assert.rejects(terminate, /did not terminate within/);
      await clock.tickAsync(10000);

      await rejection;
    });

    it('delegates real-device preinstalled launch and terminate to RemoteXPC DVT', async function () {
      const launch = sinon.stub().resolves();
      const getPidForBundleIdentifier = sinon.stub().resolves(123);
      const kill = sinon.stub().resolves();
      const close = sinon.stub().resolves();
      const dvt = {
        processControl: {launch, getPidForBundleIdentifier, kill},
        dvtService: {close},
      };
      const startDVTService = sinon.stub().resolves(dvt);
      const requireTunnelService = sinon
        .stub()
        .callsFake(async (_feature, operation) => await operation({startDVTService}));
      const driver = {
        remoteXPCFacade: {requireTunnelService},
        log: {info: sinon.stub()},
      } as any;

      const hostOps = createWdaHostOps(driver);
      await hostOps.realDevicePreinstalled?.launchPreinstalled({
        udid: 'device-1',
        bundleId: 'io.appium.wda.xctrunner',
        env: {USE_PORT: 8100},
        wdaRemotePort: 8100,
        timeoutMs: 60000,
      });
      await hostOps.realDevicePreinstalled?.terminate({
        udid: 'device-1',
        bundleId: 'io.appium.wda.xctrunner',
      });

      assert.strictEqual(startDVTService.calledTwice, true);
      assert.deepStrictEqual(startDVTService.firstCall.args, ['device-1']);
      assert.deepStrictEqual(startDVTService.secondCall.args, ['device-1']);
      assert.strictEqual(
        launch.calledWithMatch({
          bundleId: 'io.appium.wda.xctrunner',
          environment: {USE_PORT: '8100'},
          killExisting: true,
          extraOptions: {ActivateSuspended: true},
        }),
        true,
      );
      assert.strictEqual(getPidForBundleIdentifier.calledOnceWith('io.appium.wda.xctrunner'), true);
      assert.strictEqual(kill.calledOnceWith(123), true);
      assert.strictEqual(close.calledTwice, true);
    });

    it('falls back to devicectl launch on macOS below iOS 27 if RemoteXPC launch fails', async function () {
      await withPlatformAsync('darwin', async () => {
        const launchApp = sinon.stub().resolves();
        const requireTunnelService = sinon.stub().rejects(new Error('No tunnel'));
        const driver = {
          remoteXPCFacade: {requireTunnelService},
          device: {devicectl: {launchApp}},
          opts: {platformVersion: '18.0'},
          log: {warn: sinon.stub()},
        } as any;

        const hostOps = createWdaHostOps(driver);
        await hostOps.realDevicePreinstalled?.launchPreinstalled({
          udid: 'device-1',
          bundleId: 'io.appium.wda.xctrunner',
          env: {USE_PORT: 8100},
          wdaRemotePort: 8100,
          timeoutMs: 60000,
        });

        assert.strictEqual(launchApp.calledOnceWith('io.appium.wda.xctrunner'), true);
        assert.deepStrictEqual(launchApp.firstCall.args[1], {
          env: {USE_PORT: 8100},
          terminateExisting: true,
        });
      });
    });

    it('falls back to devicectl terminate on macOS if RemoteXPC terminate fails', async function () {
      await withPlatformAsync('darwin', async () => {
        const terminateApp = sinon.stub().resolves();
        const requireTunnelService = sinon.stub().rejects(new Error('No tunnel'));
        const driver = {
          remoteXPCFacade: {requireTunnelService},
          device: {devicectl: {terminateApp}},
          opts: {platformVersion: '27.0'},
          log: {warn: sinon.stub()},
        } as any;

        const hostOps = createWdaHostOps(driver);
        await hostOps.realDevicePreinstalled?.terminate({
          udid: 'device-1',
          bundleId: 'io.appium.wda.xctrunner',
        });

        assert.strictEqual(terminateApp.calledOnceWith('io.appium.wda.xctrunner'), true);
      });
    });

    it('does not fall back to devicectl launch on iOS/tvOS 27+ if RemoteXPC launch fails', async function () {
      await withPlatformAsync('darwin', async () => {
        const launchApp = sinon.stub().resolves();
        const requireTunnelService = sinon.stub().rejects(new Error('No tunnel'));
        const driver = {
          remoteXPCFacade: {requireTunnelService},
          device: {devicectl: {launchApp}},
          opts: {platformVersion: '27.0'},
          log: {warn: sinon.stub()},
        } as any;

        const hostOps = createWdaHostOps(driver);
        await assert.rejects(
          hostOps.realDevicePreinstalled?.launchPreinstalled({
            udid: 'device-1',
            bundleId: 'io.appium.wda.xctrunner',
            env: {USE_PORT: 8100},
            wdaRemotePort: 8100,
            timeoutMs: 60000,
          }) as Promise<void>,
          /Failed to launch the preinstalled WebDriverAgent via RemoteXPC/,
        );

        assert.strictEqual(launchApp.called, false);
      });
    });
  });
});
