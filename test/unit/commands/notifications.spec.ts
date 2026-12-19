import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('notification commands', function () {
  let driver: XCUITestDriver;
  let pushStub: sinon.SinonStub;
  let proxyStub: sinon.SinonStub;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    pushStub = sinon.stub().resolves();
    driver._device = {pushNotification: pushStub} as any;
    proxyStub = sinon.stub(driver, 'proxyCommand').resolves();
  });

  describe('mobilePushNotification', function () {
    const bundleId = 'com.example.app';
    const payload = {aps: {alert: 'hello', badge: 1}};

    it('should reject on a real device', async function () {
      sinon.stub(driver, 'isSimulator').returns(false);
      await assert.rejects(
        driver.mobilePushNotification(bundleId, payload),
        /Push notification can only be performed on Simulator/,
      );
      assert.strictEqual(pushStub.notCalled, true);
    });

    describe('simulator', function () {
      beforeEach(function () {
        sinon.stub(driver, 'isSimulator').returns(true);
      });

      it('should reject an empty bundle id', async function () {
        await assert.rejects(driver.mobilePushNotification('', payload), errors.InvalidArgumentError);
        assert.strictEqual(pushStub.notCalled, true);
      });

      it('should reject a payload that is not a dictionary', async function () {
        await assert.rejects(
          driver.mobilePushNotification(bundleId, 'hello' as any),
          /'payload' argument value must be a valid dictionary/,
        );
        assert.strictEqual(pushStub.notCalled, true);
      });

      it('should reject a payload without an aps key', async function () {
        await assert.rejects(
          driver.mobilePushNotification(bundleId, {} as any),
          /'payload.aps' value must be a valid dictionary/,
        );
        assert.strictEqual(pushStub.notCalled, true);
      });

      it('should reject a payload whose aps value is not a dictionary', async function () {
        await assert.rejects(
          driver.mobilePushNotification(bundleId, {aps: 'hello'} as any),
          /'payload.aps' value must be a valid dictionary/,
        );
        assert.strictEqual(pushStub.notCalled, true);
      });

      it('should push the payload with the target bundle id', async function () {
        await driver.mobilePushNotification(bundleId, payload);
        const expected = {...payload, 'Simulator Target Bundle': bundleId};
        assert.strictEqual(pushStub.calledOnce, true);
        assert.deepStrictEqual(pushStub.firstCall.args, [expected]);
      });
    });
  });

  describe('mobileExpectNotification', function () {
    const name = 'com.example.notification';

    it('should send the defaults to WDA', async function () {
      await driver.mobileExpectNotification(name);
      const expected = {name, type: 'plain', timeout: 60};
      assert.deepStrictEqual(proxyStub.firstCall.args, ['/wda/expectNotification', 'POST', expected]);
      assert.strictEqual(proxyStub.calledOnce, true);
    });

    it('should pass the type and timeout to WDA', async function () {
      await driver.mobileExpectNotification(name, 'darwin', 5.5);
      const expected = {name, type: 'darwin', timeout: 5.5};
      assert.deepStrictEqual(proxyStub.firstCall.args, ['/wda/expectNotification', 'POST', expected]);
    });
  });
});
