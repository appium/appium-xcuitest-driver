import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';
import {mergeDeep} from '../../../lib/utils/index.js';

describe('general commands', function () {
  const driver = new XCUITestDriver({} as any);

  let mockDriver: sinon.SinonMock;

  beforeEach(function () {
    mockDriver = sinon.mock(driver);
  });

  afterEach(function () {
    mockDriver.verify();
  });

  describe('setUrl', function () {
    it('should dispatch a native simulator URL to its registered handler', async function () {
      const simulatorDriver = new XCUITestDriver({} as any);
      const openUrl = sinon.stub().resolves();
      simulatorDriver._device = {openUrl} as any;
      const url = 'myapp://items/42?filter=a%20b&sort=name#details';

      await simulatorDriver.setUrl(url);

      sinon.assert.calledOnceWithExactly(openUrl, url, {waitForSafari: false});
    });
  });

  describe('background', function () {
    it('should deactivate app for the given time if seconds is zero or greater', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/wda/deactivateApp', 'POST', {duration: 0.5}, true);
      await driver.background(0.5);
    });

    it('should switch to home screen if seconds less than zero', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/wda/homescreen', 'POST', {}, false);
      await driver.background(-1);
    });

    it('should switch to home screen if seconds is null', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/wda/homescreen', 'POST', {}, false);
      await driver.background();
    });
  });

  describe('touch id', function () {
    let sandbox: sinon.SinonSandbox;

    let device: {sendBiometricMatch: sinon.SinonStub; devicectl?: any};
    let isSimulatorStub: sinon.SinonStub;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
      device = {
        sendBiometricMatch: sandbox.stub(),
      };
      driver._device = device as any;
      isSimulatorStub = sandbox.stub(driver, 'isSimulator').returns(true);
    });

    afterEach(function () {
      sandbox.restore();
    });

    it('should send default request to Simulator', async function () {
      await driver.touchId();
      assert.strictEqual(device.sendBiometricMatch.calledOnceWithExactly(true, 'touchId'), true);
    });

    it('should send request to Simulator with false', async function () {
      await driver.touchId(false);
      assert.strictEqual(device.sendBiometricMatch.calledOnceWithExactly(false, 'touchId'), true);
    });

    it('should not be called on a real device', async function () {
      isSimulatorStub.returns(false);
      device.devicectl = true;
      await assert.rejects(driver.touchId());

      assert.strictEqual(device.sendBiometricMatch.called, false);
    });
  });

  describe('toggleEnrollTouchID', function () {
    let sandbox: sinon.SinonSandbox;
    let device: {enrollBiometric: sinon.SinonStub; devicectl?: any};
    let isSimulatorStub: sinon.SinonStub;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
      device = {
        enrollBiometric: sandbox.stub(),
      };
      driver._device = device as any;
      isSimulatorStub = sandbox.stub(driver, 'isSimulator').returns(true);
    });

    afterEach(function () {
      sandbox.restore();
    });

    it('should be called on a Simulator', async function () {
      (driver.opts as Record<string, any>).allowTouchIdEnroll = true;
      await driver.toggleEnrollTouchId();
      assert.strictEqual(device.enrollBiometric.calledOnce, true);
    });

    it('should not be called on a real device', async function () {
      isSimulatorStub.returns(false);
      device.devicectl = true;
      (driver.opts as Record<string, any>).allowTouchIdEnroll = true;
      await assert.rejects(driver.toggleEnrollTouchId());
      assert.strictEqual(device.enrollBiometric.called, false);
    });
  });

  describe('nativeWebTap as a setting', function () {
    // create new driver with no opts
    let driver: XCUITestDriver;
    const startupSandbox = sinon.createSandbox();

    const baseCaps = {
      firstMatch: [{}],
      alwaysMatch: {
        platformName: 'iOS',
        'appium:deviceName': 'bar',
        'appium:app': '/fake',
      },
    };

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      startupSandbox.stub(driver as any, 'resolveTargetDevice');
      startupSandbox.stub(driver as any, 'start');
    });

    afterEach(function () {
      startupSandbox.restore();
      driver = null as any;
    });

    it('should start out with setting defaulting to false', async function () {
      assert.strictEqual((await driver.getSettings()).nativeWebTap, false);
    });

    it('should default to value sent in caps after session starts', async function () {
      assert.strictEqual((await driver.getSettings()).nativeWebTap, false);
      await driver.createSession(
        mergeDeep({}, structuredClone(baseCaps), {
          alwaysMatch: {
            'appium:nativeWebTap': true,
          },
        }) as any,
      );
      assert.strictEqual((await driver.getSettings()).nativeWebTap, true);
    });

    it('should update opts value based on settings update', async function () {
      assert.strictEqual((await driver.getSettings()).nativeWebTap, false);
      await driver.updateSettings({nativeWebTap: true});
      assert.strictEqual((await driver.getSettings()).nativeWebTap, true);
      assert.strictEqual(driver.opts.nativeWebTap, true);
      await driver.updateSettings({nativeWebTap: false});
      assert.strictEqual((await driver.getSettings()).nativeWebTap, false);
      assert.strictEqual(driver.opts.nativeWebTap, false);
    });
  });
});
