import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('appearance commands', function () {
  let driver: XCUITestDriver;
  let proxyStub: sinon.SinonStub;
  let siriStub: sinon.SinonStub;
  let simulatorSetStub: sinon.SinonStub;
  let simulatorGetStub: sinon.SinonStub;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    driver.opts.platformVersion = '17.0';
    proxyStub = sinon.stub(driver, 'proxyCommand').resolves();
    siriStub = sinon.stub(driver, 'mobileSiriCommand').resolves();
    simulatorSetStub = sinon.stub().resolves();
    simulatorGetStub = sinon.stub().resolves('dark');
    driver._device = {setAppearance: simulatorSetStub, getAppearance: simulatorGetStub} as any;
  });

  function asSimulator(): void {
    sinon.stub(driver, 'isSimulator').returns(true);
  }

  function asRealDevice(): void {
    sinon.stub(driver, 'isSimulator').returns(false);
  }

  describe('mobileSetAppearance', function () {
    it('should reject an unknown style before touching the device', async function () {
      asSimulator();
      await assert.rejects(driver.mobileSetAppearance('blue' as any), /either 'light' or 'dark'/);
      assert.strictEqual(simulatorSetStub.notCalled, true);
      assert.strictEqual(proxyStub.notCalled, true);
    });

    it('should reject below iOS 12', async function () {
      asSimulator();
      driver.opts.platformVersion = '11.4';
      await assert.rejects(driver.mobileSetAppearance('dark'), /only supported since iOS 12/);
      assert.strictEqual(simulatorSetStub.notCalled, true);
    });

    it('should use simctl on a simulator', async function () {
      asSimulator();
      await driver.mobileSetAppearance('dark');
      assert.strictEqual(simulatorSetStub.calledOnceWithExactly('dark'), true);
      assert.strictEqual(proxyStub.notCalled, true);
      assert.strictEqual(siriStub.notCalled, true);
    });

    it('should fall back to WDA if simctl fails on a simulator', async function () {
      asSimulator();
      simulatorSetStub.rejects(new Error('simctl failed'));
      await driver.mobileSetAppearance('light');
      assert.strictEqual(simulatorSetStub.calledOnceWithExactly('light'), true);
      assert.deepStrictEqual(proxyStub.firstCall.args, ['/wda/device/appearance', 'POST', {name: 'light'}, false]);
      assert.strictEqual(siriStub.notCalled, true);
    });

    it('should call WDA on a real device', async function () {
      asRealDevice();
      await driver.mobileSetAppearance('dark');
      assert.deepStrictEqual(proxyStub.firstCall.args, ['/wda/device/appearance', 'POST', {name: 'dark'}, false]);
      assert.strictEqual(simulatorSetStub.notCalled, true);
    });

    it('should fall back to a Siri command if WDA fails', async function () {
      asRealDevice();
      proxyStub.rejects(new Error('unknown command'));
      await driver.mobileSetAppearance('dark');
      assert.strictEqual(siriStub.calledOnceWithExactly('Turn on dark mode'), true);
    });

    it('should ask Siri to turn dark mode off for the light style', async function () {
      asRealDevice();
      proxyStub.rejects(new Error('unknown command'));
      await driver.mobileSetAppearance('light');
      assert.strictEqual(siriStub.calledOnceWithExactly('Turn off dark mode'), true);
    });
  });

  describe('mobileGetAppearance', function () {
    it('should return unsupported below iOS 12', async function () {
      asSimulator();
      driver.opts.platformVersion = '11.4';
      assert.deepStrictEqual(await driver.mobileGetAppearance(), {style: 'unsupported'});
      assert.strictEqual(simulatorGetStub.notCalled, true);
      assert.strictEqual(proxyStub.notCalled, true);
    });

    it('should read the style via simctl on a simulator', async function () {
      asSimulator();
      assert.deepStrictEqual(await driver.mobileGetAppearance(), {style: 'dark'});
      assert.strictEqual(proxyStub.notCalled, true);
    });

    it('should fall back to WDA device info if simctl fails', async function () {
      asSimulator();
      simulatorGetStub.rejects(new Error('simctl failed'));
      proxyStub.resolves({userInterfaceStyle: 'light'});
      assert.deepStrictEqual(await driver.mobileGetAppearance(), {style: 'light'});
      assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/device/info', 'GET'), true);
    });

    it('should return unknown from simctl without consulting WDA', async function () {
      asSimulator();
      simulatorGetStub.resolves('unknown');
      assert.deepStrictEqual(await driver.mobileGetAppearance(), {style: 'unknown'});
      assert.strictEqual(proxyStub.notCalled, true);
    });

    // A defensive branch only: the simulator library maps every raw value to
    // 'light', 'dark' or 'unknown', so it does not return an empty style today
    it('should fall back to WDA device info if simctl returns no style', async function () {
      asSimulator();
      simulatorGetStub.resolves('');
      proxyStub.resolves({userInterfaceStyle: 'light'});
      assert.deepStrictEqual(await driver.mobileGetAppearance(), {style: 'light'});
      assert.strictEqual(simulatorGetStub.calledOnce, true);
      assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/device/info', 'GET'), true);
    });

    it('should read the style from WDA device info on a real device', async function () {
      asRealDevice();
      proxyStub.resolves({userInterfaceStyle: 'dark'});
      assert.deepStrictEqual(await driver.mobileGetAppearance(), {style: 'dark'});
      assert.strictEqual(simulatorGetStub.notCalled, true);
    });

    it('should return unknown if WDA does not report a style', async function () {
      asRealDevice();
      proxyStub.resolves({});
      assert.deepStrictEqual(await driver.mobileGetAppearance(), {style: 'unknown'});
    });
  });
});
