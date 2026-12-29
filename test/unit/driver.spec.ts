import assert from 'node:assert/strict';
import net from 'node:net';
import {describe, it, beforeEach, afterEach, mock} from 'node:test';

import xcode from 'appium-xcode';
import {WebDriverProxy} from 'appium/driver.js';
import sinon from 'sinon';

import * as appModule from '../../lib/commands/helpers/app.js';
import * as validationModule from '../../lib/commands/helpers/validation.js';
import type {XCUITestDriverOpts} from '../../lib/desired-caps.js';
import * as realDeviceDriverOpsModule from '../../lib/device/real-device-driver-ops.js';
import {RealDevice} from '../../lib/device/real-device-management.js';
import * as simulatorManagementModule from '../../lib/device/simulator-management.js';
import * as wdaHostOpsModule from '../../lib/device/wda-host-ops.js';
import * as utilsIndexModule from '../../lib/utils/index.js';
import {mergeDeep} from '../../lib/utils/index.js';
import {UNIT_LONG_TIMEOUT_MS} from './helpers.js';

// driver.js consumes getAndCheckXcodeVersion through the utils barrel, so the barrel (not xcode.js) is what must
// be mocked: once a re-exporting module has been evaluated, its bindings to a dependency are fixed and don't
// observe a later mock.module() call for that dependency.
const VALIDATION_PATH = '../../lib/commands/helpers/validation.js';
const UTILS_INDEX_PATH = '../../lib/utils/index.js';
const APP_PATH = '../../lib/commands/helpers/app.js';
const REAL_DEVICE_DRIVER_OPS_PATH = '../../lib/device/real-device-driver-ops.js';
const SIMULATOR_MANAGEMENT_PATH = '../../lib/device/simulator-management.js';

let importCounter = 0;
function importFresh(specifier: string) {
  return import(`${specifier}?mock=${importCounter++}`);
}

const defaultCheckAppPresent = async () => {};
const defaultAssertWdaHostSessionCapsSupported = () => {};
const defaultAssertWdaHostPlatformSupported = () => {};
const defaultGetAndCheckXcodeVersion = async () => ({
  versionString: '20.0',
  versionFloat: 20.0,
  major: 20,
  minor: 0,
  toString() {
    return '20.0';
  },
});
const defaultGetAndCheckIosSdkVersion = utilsIndexModule.getAndCheckIosSdkVersion;
const defaultInstallToRealDevice = async () => {};
const defaultInstallToSimulator = async () => {};
const defaultInstallAUT = async () => {};
const defaultGetExistingSim = async () => null;
const defaultCreateSim = simulatorManagementModule.createSim;

let currentCheckAppPresent: (...args: any[]) => any = defaultCheckAppPresent;
let currentAssertWdaHostSessionCapsSupported: (...args: any[]) => any = defaultAssertWdaHostSessionCapsSupported;
let currentAssertWdaHostPlatformSupported: (...args: any[]) => any = defaultAssertWdaHostPlatformSupported;
let currentGetAndCheckXcodeVersion: (...args: any[]) => any = defaultGetAndCheckXcodeVersion;
let currentGetAndCheckIosSdkVersion: (...args: any[]) => any = defaultGetAndCheckIosSdkVersion;
let currentInstallToRealDevice: (...args: any[]) => any = defaultInstallToRealDevice;
let currentInstallToSimulator: (...args: any[]) => any = defaultInstallToSimulator;
let currentInstallAUT: (...args: any[]) => any = defaultInstallAUT;
let currentGetExistingSim: (...args: any[]) => any = defaultGetExistingSim;
let currentCreateSim: (...args: any[]) => any = defaultCreateSim;

mock.module(VALIDATION_PATH, {
  namedExports: {
    ...validationModule,
    checkAppPresent: (...args: any[]) => currentCheckAppPresent(...args),
  },
});
mock.module(APP_PATH, {
  namedExports: {
    ...appModule,
    installAUT: (...args: any[]) => currentInstallAUT(...args),
  },
});
mock.module(UTILS_INDEX_PATH, {
  namedExports: {
    ...utilsIndexModule,
    getAndCheckXcodeVersion: (...args: any[]) => currentGetAndCheckXcodeVersion(...args),
    getAndCheckIosSdkVersion: (...args: any[]) => currentGetAndCheckIosSdkVersion(...args),
  },
});
mock.module('../../lib/device/wda-host-ops.js', {
  namedExports: {
    ...wdaHostOpsModule,
    assertWdaHostSessionCapsSupported: (...args: any[]) => currentAssertWdaHostSessionCapsSupported(...args),
    assertWdaHostPlatformSupported: (...args: any[]) => currentAssertWdaHostPlatformSupported(...args),
  },
});
mock.module(REAL_DEVICE_DRIVER_OPS_PATH, {
  namedExports: {
    ...realDeviceDriverOpsModule,
    installToRealDevice: (...args: any[]) => currentInstallToRealDevice(...args),
  },
});
mock.module(SIMULATOR_MANAGEMENT_PATH, {
  namedExports: {
    ...simulatorManagementModule,
    installToSimulator: (...args: any[]) => currentInstallToSimulator(...args),
    getExistingSim: (...args: any[]) => currentGetExistingSim(...args),
    createSim: (...args: any[]) => currentCreateSim(...args),
  },
});

const {XCUITestDriver} = await importFresh('../../lib/driver.js');

// A fresh app.js copy (the mock applies to the plain specifier only) so its real installAUT runs, with
// only its real-device-driver-ops.js/simulator-management.js dependencies mocked above.
const {installAUT: installAUTWithRealDeviceMocks} = await importFresh(APP_PATH);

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

const caps = {
  fistMatch: [{}],
  alwaysMatch: {
    platformName: 'iOS',
    'appium:deviceName': 'iPhone 6',
    'appium:app': '/foo.app',
    'appium:platformVersion': '10.0',
  },
};

describe('XCUITestDriver', function () {
  let sandbox: sinon.SinonSandbox;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
  });

  afterEach(function () {
    sandbox.restore();
    currentCheckAppPresent = defaultCheckAppPresent;
    currentAssertWdaHostSessionCapsSupported = defaultAssertWdaHostSessionCapsSupported;
    currentAssertWdaHostPlatformSupported = defaultAssertWdaHostPlatformSupported;
    currentGetAndCheckXcodeVersion = defaultGetAndCheckXcodeVersion;
    currentGetAndCheckIosSdkVersion = defaultGetAndCheckIosSdkVersion;
    currentInstallToRealDevice = defaultInstallToRealDevice;
    currentInstallToSimulator = defaultInstallToSimulator;
    currentInstallAUT = defaultInstallAUT;
    currentGetExistingSim = defaultGetExistingSim;
    currentCreateSim = defaultCreateSim;
  });

  describe('getDefaultUrl', function () {
    let driver: InstanceType<typeof XCUITestDriver>;
    let realDevice: RealDevice;

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      realDevice = new RealDevice('1234', {} as XCUITestDriverOpts);
      // Mock _wda to avoid getter throwing error
      // For simulators, url.port should be undefined to allow wdaLocalPort to be used
      driver._wda = {
        url: {port: undefined},
      } as any;
    });

    it('real device', function () {
      driver._device = realDevice;
      // For real devices, wda.url.port should be used if available
      driver._wda = {
        url: {port: 8100},
      } as any;
      assert.strictEqual(driver.getDefaultUrl(), 'http://127.0.0.1:8100/health');
    });

    it('simulator with ipv4', function () {
      driver.opts.wdaLocalPort = 8111;
      assert.strictEqual(driver.getDefaultUrl(), 'http://127.0.0.1:8111/health');
    });

    it('simulator with ipv6', function () {
      driver.opts.address = '::1';
      assert.strictEqual(driver.getDefaultUrl(), 'http://127.0.0.1:8100/health');
    });
  });

  describe('determineDevice host utility gating', function () {
    let driver: InstanceType<typeof XCUITestDriver>;

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
    });

    it('rejects strict non-macOS sessions without udid before SDK lookup', async function () {
      await withPlatformAsync('linux', async () => {
        driver.opts = {
          webDriverAgentUrl: 'http://127.0.0.1:8100',
          deviceName: 'iPhone 15',
        } as any;
        driver.lifecycleData = {} as any;
        const sdkStub = sandbox.stub(xcode, 'getMaxIOSSDK').resolves('18.0');

        await assert.rejects(driver.determineDevice(), /real-device 'appium:udid'/);
        assert.strictEqual(sdkStub.notCalled, true);
      });
    });

    it('rejects automatic udid selection in strict non-macOS mode', async function () {
      await withPlatformAsync('linux', async () => {
        driver.opts = {
          usePreinstalledWDA: true,
          udid: 'auto',
          platformVersion: '18.0',
        } as any;
        driver.lifecycleData = {} as any;

        await assert.rejects(driver.determineDevice(), /Automatic device selection/);
      });
    });

    it('treats explicit udid as a real device in strict non-macOS mode', async function () {
      await withPlatformAsync('linux', async () => {
        driver.opts = {
          usePreinstalledWDA: true,
          udid: 'device-1',
          platformVersion: '18.0',
        } as any;
        driver.lifecycleData = {} as any;

        const result = await driver.determineDevice();

        assert.strictEqual(result.realDevice, true);
        assert.strictEqual(result.udid, 'device-1');
        assert.ok(result.device instanceof RealDevice);
      });
    });
  });

  describe('platformVersion of a reused simulator', function () {
    it('is set in the session options and in the returned capabilities', async function () {
      await withPlatformAsync('darwin', async () => {
        const driver = new XCUITestDriver({} as any);
        driver.opts = {platformName: 'iOS', deviceName: 'iPhone 16', platformVersion: '18'} as any;
        driver.caps = {platformVersion: '18'} as any;
        driver.lifecycleData = {} as any;
        currentGetExistingSim = async () => ({udid: 'SIM-18-2', getPlatformVersion: async () => '18.2'});
        currentGetAndCheckIosSdkVersion = async () => '18.5';

        const {device, realDevice} = await driver.determineDevice();
        driver._device = device;
        await driver.preparePlatformEnvironment();

        assert.strictEqual(realDevice, false);
        assert.strictEqual(driver.opts.platformVersion, '18.2');
        assert.strictEqual(driver.caps.platformVersion, '18.2');
      });
    });
  });

  describe('simulator created for a session that fails to read its version', function () {
    it('is deleted once, and not again when the session is cleaned up', async function () {
      await withPlatformAsync('darwin', async () => {
        const driver = new XCUITestDriver({} as any);
        driver.opts = {
          platformName: 'iOS',
          deviceName: 'iPhone 16',
          platformVersion: '18',
          enforceFreshSimulatorCreation: true,
        } as any;
        driver.lifecycleData = {} as any;
        sandbox.stub(driver, 'stop').resolves();
        // the fake below is not a BaseSimulator instance
        sandbox.stub(driver, 'isSimulator').callsFake(() => Boolean(driver._device));
        const versionError = new Error('CoreSimulator is not available');
        const simulator = {
          udid: 'NEW-UDID',
          getPlatformVersion: sandbox.stub().rejects(versionError),
          shutdown: sandbox.stub().resolves(),
          delete: sandbox.stub().resolves(),
        };
        currentCreateSim = async () => simulator;
        currentGetAndCheckIosSdkVersion = async () => '18.5';

        await assert.rejects(driver.determineDevice(), (err) => err === versionError);
        // createSession does this when the session startup fails
        await driver.deleteSession();

        assert.strictEqual(simulator.delete.callCount, 1);
      });
    });
  });

  describe('driver commands', function () {
    describe('status', function () {
      let driver: InstanceType<typeof XCUITestDriver>;
      let wdProxyCommandSpy: sinon.SinonStubbedMember<typeof WebDriverProxy.prototype.command>;

      beforeEach(function () {
        driver = new XCUITestDriver({} as any);

        // fake the proxy to WDA
        const jwproxy = new WebDriverProxy();
        wdProxyCommandSpy = sandbox.stub(jwproxy, 'command').resolves({some: 'thing'});
        driver._wda = {
          jwproxy,
        } as any;
      });

      it('should not have wda status by default', async function () {
        const status = await driver.getStatus();
        assert.strictEqual(wdProxyCommandSpy.calledOnce, false);
        assert.strictEqual(status.wda, undefined);
      });

      it('should return wda status if cached', async function () {
        driver.cachedWdaStatus = {};
        const status = await driver.getStatus();
        assert.strictEqual(wdProxyCommandSpy.called, false);
        assert.ok(status.wda);
      });

      it('should answer getStatus through executeCommand without entering the base command queue', async function () {
        const baseExecuteCommand = sandbox.stub(Object.getPrototypeOf(XCUITestDriver.prototype), 'executeCommand');
        const status = await driver.executeCommand('getStatus');
        assert.strictEqual(baseExecuteCommand.called, false);
        assert.strictEqual(status.ready, true);
      });
    });

    describe('createSession', function () {
      let driver: InstanceType<typeof XCUITestDriver>;
      let device: any;
      let realDevice: RealDevice;

      afterEach(async function () {
        await driver.deleteSession();
      });
      beforeEach(function () {
        driver = new XCUITestDriver({} as any);
        device = {
          shutdown: () => {},
          isRunning() {
            return true;
          },
          stat() {
            return {state: 'Booted'};
          },
          getWebInspectorSocket() {
            return '/path/to/uds.socket';
          },
          setReduceTransparency: () => {},
          setAutoFillPasswords: () => {},
          reset: () => {},
          attachRemoteXPCFacade: () => {},
        };
        const cacheMock = sandbox.mock(driver.appInfosCache);
        cacheMock.expects('extractBundleId').once().returns('bundle.id');
        realDevice = null as any;
        sandbox.stub(driver, 'determineDevice').callsFake(async () => ({device, realDevice, udid: 'stuff'}) as any);
        sandbox.stub(driver, 'configureApp');
        sandbox.stub(driver, 'startLogCapture');
        sandbox.stub(driver, 'startSim');
        sandbox.stub(driver, 'startWda');
        currentInstallAUT = sandbox.stub();
        sandbox.stub(driver, 'connectToRemoteDebugger');
        sandbox.stub(xcode, 'getMaxIOSSDK').resolves('10.0');
        currentCheckAppPresent = sandbox.stub();
        currentAssertWdaHostSessionCapsSupported = sandbox.stub();
        currentAssertWdaHostPlatformSupported = sandbox.stub();
        currentGetAndCheckXcodeVersion = sandbox.stub().resolves({
          versionString: '20.0',
          versionFloat: 20.0,
          major: 20,
          minor: 0,
          toString() {
            return '20.0';
          },
        });
      });

      it('should include server capabilities', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        const resCaps = await driver.createSession(structuredClone(caps) as any);
        assert.strictEqual((resCaps[1] as any).javascriptEnabled, true);
      });

      it('logs the real error when session startup fails', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        const bootError = new Error('WDA failed to start on port 8100');
        sandbox.stub(driver, 'start').rejects(bootError);
        sandbox.stub(driver, 'deleteSession').resolves();
        const errorSpy = sandbox.spy(driver.log, 'error');

        await assert.rejects(driver.createSession(structuredClone(caps) as any), /WDA failed to start on port 8100/);

        const logged = errorSpy
          .getCalls()
          .map((c: any) => String(c.args[0]))
          .join('\n');
        assert.ok(
          logged.includes('WDA failed to start on port 8100'),
          `Expected the startup failure to be logged, got: ${JSON.stringify(logged)}`,
        );
      });

      it('should call startLogCapture', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        const resCaps = await driver.createSession(
          mergeDeep({}, structuredClone(caps), {
            alwaysMatch: {
              'appium:skipLogCapture': false,
            },
          }) as any,
        );
        assert.strictEqual((resCaps[1] as any).javascriptEnabled, true);
        assert.strictEqual((driver.startLogCapture as any).called, true);
      });
      it('should not call startLogCapture', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        const resCaps = await driver.createSession(
          mergeDeep({}, structuredClone(caps), {
            alwaysMatch: {
              'appium:skipLogCapture': true,
            },
          }) as any,
        );
        assert.strictEqual((resCaps[1] as any).javascriptEnabled, true);
        assert.strictEqual((driver.startLogCapture as any).called, false);
      });
      it('should call setReduceTransparency for a simulator', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        sandbox.stub(driver, 'isSimulator').returns(true);
        const spy = sandbox.stub(device, 'setReduceTransparency').resolves({device, realDevice});
        await driver.createSession(
          mergeDeep({}, structuredClone(caps), {
            alwaysMatch: {'appium:reduceTransparency': true},
          }) as any,
        );
        assert.strictEqual(spy.calledOnce, true);
        assert.strictEqual(spy.firstCall.args[0], true);
      });

      it('should not call setReduceTransparency for a real device', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        device.devicectl = true;
        const spy = sandbox.stub(device, 'setReduceTransparency').resolves({device, realDevice});
        await driver.createSession(
          mergeDeep({}, structuredClone(caps), {
            alwaysMatch: {'appium:reduceTransparency': true},
          }) as any,
        );
        assert.strictEqual(spy.notCalled, true);
      });

      it('should call setAutoFillPasswords for a simulator', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        sandbox.stub(driver, 'isSimulator').returns(true);
        const spy = sandbox.stub(device, 'setAutoFillPasswords').resolves({device, realDevice});
        await driver.createSession(
          mergeDeep({}, structuredClone(caps), {
            alwaysMatch: {'appium:autoFillPasswords': true},
          }) as any,
        );
        assert.strictEqual(spy.calledOnce, true);
        assert.strictEqual(spy.firstCall.args[0], true);
      });
      it('should not call setAutoFillPasswords for a real device', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        device.devicectl = true;
        const spy = sandbox.stub(device, 'setAutoFillPasswords').resolves({device, realDevice});
        await driver.createSession(
          mergeDeep({}, structuredClone(caps), {
            alwaysMatch: {'appium:autoFillPasswords': true},
          }) as any,
        );
        assert.strictEqual(spy.notCalled, true);
      });

      it(
        'should reject watchOS sessions that resolved to a real device',
        {timeout: UNIT_LONG_TIMEOUT_MS},
        async function () {
          realDevice = {} as any;
          await assert.rejects(
            driver.createSession(
              mergeDeep({}, structuredClone(caps), {
                alwaysMatch: {platformName: 'watchOS'},
              }) as any,
            ),
            /Real watchOS device testing is not supported/,
          );
        },
      );

      it('should throw an error if mjpegServerPort is occupied', {timeout: UNIT_LONG_TIMEOUT_MS}, async function () {
        device.devicectl = true;
        const server = net.createServer();
        await new Promise<void>((resolve, reject) => {
          server.listen(9100, () => resolve());
          server.on('error', reject);
        });
        try {
          await assert.rejects(
            driver.createSession(
              mergeDeep({}, structuredClone(caps), {
                alwaysMatch: {'appium:mjpegServerPort': 9100},
              }) as any,
            ),
            /mjpegServerPort.*port #9100 is occupied/,
          );
        } finally {
          await new Promise((resolve, reject) => {
            server.close(resolve);
            server.on('error', reject);
          });
        }
      });
    });

    describe('execute', function () {
      let driver: InstanceType<typeof XCUITestDriver>;
      const deviceInfoResponse = {some: 'thing'};

      beforeEach(function () {
        driver = new XCUITestDriver({} as any);
        const jwproxy = new WebDriverProxy();
        sandbox.stub(jwproxy, 'command').resolves(deviceInfoResponse);
        driver._wda = {
          jwproxy,
        } as any;
      });

      it('should allow execute methods without whitespace', async function () {
        assert.deepStrictEqual(await driver.execute('mobile:deviceInfo'), deviceInfoResponse);
      });

      it('should allow execute methods with hella whitespace', async function () {
        assert.deepStrictEqual(await driver.execute('mobile:           deviceInfo'), deviceInfoResponse);
      });

      it('should allow execute methods with leading/trailing whitespace', async function () {
        assert.deepStrictEqual(await driver.execute(' mobile: deviceInfo '), deviceInfoResponse);
      });
    });
  });

  describe('setupSessionSettings', function () {
    it('should not send WDA settings without capabilities', async function () {
      const driver = new XCUITestDriver({} as any);
      const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves();
      await driver.setupSessionSettings();
      assert.strictEqual(proxyStub.called, false);
    });

    it('should send screenshotQuality capability to WDA', async function () {
      for (const screenshotQuality of [0, 1, 2, 3]) {
        const driver = new XCUITestDriver({} as any);
        driver.opts.screenshotQuality = screenshotQuality;
        const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves();
        await driver.setupSessionSettings();
        assert.ok(
          proxyStub.calledWith('/appium/settings', 'POST', {settings: {screenshotQuality}}),
          `screenshotQuality ${screenshotQuality} was not sent`,
        );
      }
    });
  });

  describe('getSettings', function () {
    it('should return WDA settings merged with driver settings', async function () {
      const driver = new XCUITestDriver({} as any);
      driver.jwpProxyActive = true;
      const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves({screenshotQuality: 3});
      const settings = await driver.getSettings();
      assert.ok(proxyStub.calledOnceWith('/appium/settings', 'GET'));
      assert.strictEqual(settings.screenshotQuality, 3);
      assert.strictEqual(settings.webScreenshotMode, 'native');
    });

    it('should return driver settings if WDA is not running', async function () {
      const driver = new XCUITestDriver({} as any);
      const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves({screenshotQuality: 3});
      const settings = await driver.getSettings();
      assert.strictEqual(proxyStub.called, false);
      assert.strictEqual(settings.screenshotQuality, undefined);
      assert.strictEqual(settings.webScreenshotMode, 'native');
    });

    it('should return driver settings if WDA settings cannot be retrieved', async function () {
      const driver = new XCUITestDriver({} as any);
      driver.jwpProxyActive = true;
      sandbox.stub(driver, 'proxyCommand').rejects(new Error('boom'));
      const settings = await driver.getSettings();
      assert.strictEqual(settings.screenshotQuality, undefined);
      assert.strictEqual(settings.webScreenshotMode, 'native');
    });
  });

  describe('command overrides', function () {
    it('should expose commands as prototype methods', function () {
      for (const name of ['getAlertText', 'mobileGetBatteryInfo', 'startWda', 'getPageSource']) {
        assert.strictEqual(Object.hasOwn(new XCUITestDriver({} as any), name), false, name);
      }
    });

    it('should allow descendants to override a command and call super', async function () {
      class CustomDriver extends XCUITestDriver {
        async getAlertText(): Promise<string> {
          return `custom:${await super.getAlertText()}`;
        }
      }
      const driver = new (CustomDriver as any)({});
      sandbox.stub(driver, 'isWebContext').returns(false);
      sandbox.stub(driver, 'proxyCommand').resolves('hello');
      assert.strictEqual(await driver.getAlertText(), 'custom:hello');
    });
  });

  describe('setupSessionSettings', function () {
    it('should not send WDA settings without capabilities', async function () {
      const driver = new XCUITestDriver({} as any);
      const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves();
      await driver.setupSessionSettings();
      assert.strictEqual(proxyStub.called, false);
    });

    it('should send screenshotQuality capability to WDA', async function () {
      for (const screenshotQuality of [0, 1, 2, 3]) {
        const driver = new XCUITestDriver({} as any);
        driver.opts.screenshotQuality = screenshotQuality;
        const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves();
        await driver.setupSessionSettings();
        assert.ok(
          proxyStub.calledWith('/appium/settings', 'POST', {settings: {screenshotQuality}}),
          `screenshotQuality ${screenshotQuality} was not sent`,
        );
      }
    });
  });

  describe('getSettings', function () {
    it('should return WDA settings merged with driver settings', async function () {
      const driver = new XCUITestDriver({} as any);
      driver.jwpProxyActive = true;
      const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves({screenshotQuality: 3});
      const settings = await driver.getSettings();
      assert.ok(proxyStub.calledOnceWith('/appium/settings', 'GET'));
      assert.strictEqual(settings.screenshotQuality, 3);
      assert.strictEqual(settings.webScreenshotMode, 'native');
    });

    it('should return driver settings if WDA is not running', async function () {
      const driver = new XCUITestDriver({} as any);
      const proxyStub = sandbox.stub(driver, 'proxyCommand').resolves({screenshotQuality: 3});
      const settings = await driver.getSettings();
      assert.strictEqual(proxyStub.called, false);
      assert.strictEqual(settings.screenshotQuality, undefined);
      assert.strictEqual(settings.webScreenshotMode, 'native');
    });

    it('should return driver settings if WDA settings cannot be retrieved', async function () {
      const driver = new XCUITestDriver({} as any);
      driver.jwpProxyActive = true;
      sandbox.stub(driver, 'proxyCommand').rejects(new Error('boom'));
      const settings = await driver.getSettings();
      assert.strictEqual(settings.screenshotQuality, undefined);
      assert.strictEqual(settings.webScreenshotMode, 'native');
    });
  });

  describe('installOtherApps', function () {
    let driver: InstanceType<typeof XCUITestDriver>;

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      // base-driver seals `helpers`, so give it a plain, stubbable clone here.
      driver.helpers = {...driver.helpers};
    });

    it('should install multiple apps from otherApps as string on on real devices', async function () {
      const installToRealDeviceStub = sandbox.stub();
      currentInstallToRealDevice = installToRealDeviceStub;
      sandbox.stub(driver, 'isRealDevice').returns(true);
      sandbox.stub(driver.helpers, 'configureApp').resolves('/path/to/iosApp.app');
      sandbox.mock(driver.appInfosCache).expects('extractBundleId').resolves('bundle-id');
      (driver.opts as any).device = 'some-device' as any;
      driver.lifecycleData = {createSim: false};
      driver.opts.otherApps = '/path/to/iosApp.app';
      await installAUTWithRealDeviceMocks(driver);
      assert.strictEqual((driver.isRealDevice as any).calledOnce, true);
      assert.strictEqual((driver.helpers.configureApp as any).calledOnce, true);
      assert.strictEqual(
        installToRealDeviceStub.calledOnceWithExactly('/path/to/iosApp.app', 'bundle-id', {
          skipUninstall: true,
          timeout: undefined,
        }),
        true,
      );
    });

    it('should install multiple apps from otherApps as JSON array on on real devices', async function () {
      const installToRealDeviceStub = sandbox.stub();
      currentInstallToRealDevice = installToRealDeviceStub;
      sandbox.stub(driver, 'isRealDevice').returns(true);
      const configureAppStub = sandbox.stub(driver.helpers, 'configureApp');
      configureAppStub.onCall(0).resolves('/path/to/iosApp1.app');
      configureAppStub.onCall(1).resolves('/path/to/iosApp2.app');
      sandbox
        .stub(driver.appInfosCache, 'extractBundleId')
        .onCall(0)
        .resolves('bundle-id')
        .onCall(1)
        .resolves('bundle-id2');
      (driver.opts as any).device = 'some-device' as any;
      driver.lifecycleData = {createSim: false};
      driver.opts.otherApps = '["/path/to/iosApp1.app","/path/to/iosApp2.app"]';
      await installAUTWithRealDeviceMocks(driver);
      assert.strictEqual((driver.isRealDevice as any).calledTwice, true);
      assert.strictEqual((driver.helpers.configureApp as any).calledTwice, true);
      assert.strictEqual(
        installToRealDeviceStub.calledWith('/path/to/iosApp1.app', 'bundle-id', {
          skipUninstall: true,
          timeout: undefined,
        }),
        true,
      );
      assert.strictEqual(
        installToRealDeviceStub.calledWith('/path/to/iosApp2.app', 'bundle-id2', {
          skipUninstall: true,
          timeout: undefined,
        }),
        true,
      );
    });

    it('should install multiple apps from otherApps as string on simulators', async function () {
      const installToSimulatorStub = sandbox.stub();
      currentInstallToSimulator = installToSimulatorStub;
      sandbox.stub(driver, 'isRealDevice').returns(false);
      sandbox.stub(driver.helpers, 'configureApp').resolves('/path/to/iosApp.app');
      sandbox.mock(driver.appInfosCache).expects('extractBundleId').resolves('bundle-id');
      driver.opts.noReset = false;
      (driver.opts as any).device = 'some-device' as any;
      driver.lifecycleData = {createSim: false};
      driver.opts.otherApps = '/path/to/iosApp.app';
      await installAUTWithRealDeviceMocks(driver);
      assert.strictEqual((driver.isRealDevice as any).calledOnce, true);
      assert.strictEqual((driver.helpers.configureApp as any).calledOnce, true);
      assert.strictEqual(
        installToSimulatorStub.calledOnceWithExactly('/path/to/iosApp.app', 'bundle-id', {
          newSimulator: false,
        }),
        true,
      );
    });

    it('should install multiple apps from otherApps as JSON array on simulators', async function () {
      const installToSimulatorStub = sandbox.stub();
      currentInstallToSimulator = installToSimulatorStub;
      sandbox.stub(driver, 'isRealDevice').returns(false);
      const configureAppStub = sandbox.stub(driver.helpers, 'configureApp');
      configureAppStub.onCall(0).resolves('/path/to/iosApp1.app');
      configureAppStub.onCall(1).resolves('/path/to/iosApp2.app');
      sandbox
        .stub(driver.appInfosCache, 'extractBundleId')
        .onCall(0)
        .resolves('bundle-id')
        .onCall(1)
        .resolves('bundle-id2');
      driver.opts.noReset = false;
      driver.lifecycleData = {createSim: false};
      driver.opts.otherApps = '["/path/to/iosApp1.app","/path/to/iosApp2.app"]';
      await installAUTWithRealDeviceMocks(driver);
      assert.strictEqual((driver.isRealDevice as any).calledTwice, true);
      assert.strictEqual((driver.helpers.configureApp as any).calledTwice, true);
      assert.strictEqual(
        installToSimulatorStub.calledWith('/path/to/iosApp1.app', 'bundle-id', {
          newSimulator: false,
        }),
        true,
      );
      assert.strictEqual(
        installToSimulatorStub.calledWith('/path/to/iosApp2.app', 'bundle-id2', {
          newSimulator: false,
        }),
        true,
      );
    });
  });

  describe('deleteSession simulator cleanup', function () {
    let driver: InstanceType<typeof XCUITestDriver>;
    let simulator: {udid: string; shutdown: sinon.SinonStub; delete: sinon.SinonStub};
    let runReset: sinon.SinonStub;

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      simulator = {udid: 'SIM-UDID', shutdown: sandbox.stub().resolves(), delete: sandbox.stub().resolves()};
      (driver as any)._device = simulator;
      sandbox.stub(driver, 'isSimulator').returns(true);
      sandbox.stub(driver, 'stop').resolves();
      runReset = sandbox.stub(driver as any, 'runReset').resolves();
    });

    it('should shut down, then delete the simulator created for the session', async function () {
      driver.lifecycleData = {createSim: true};
      await driver.deleteSession();
      assert.strictEqual(simulator.delete.calledOnce, true);
      assert.strictEqual(simulator.shutdown.calledBefore(simulator.delete), true);
    });

    it('should leave a pre-existing simulator alone', async function () {
      driver.lifecycleData = {createSim: false};
      await driver.deleteSession();
      assert.strictEqual(simulator.delete.called, false);
      assert.strictEqual(simulator.shutdown.called, false);
    });

    it('should reset the simulator and enforce its shutdown if resetOnSessionStartOnly is false', async function () {
      driver.opts.resetOnSessionStartOnly = false;
      await driver.deleteSession();
      assert.deepStrictEqual(runReset.args, [[true]]);
    });

    it('should not reset the simulator on session end by default', async function () {
      driver.opts.resetOnSessionStartOnly = true;
      await driver.deleteSession();
      assert.strictEqual(runReset.called, false);
    });
  });
});
