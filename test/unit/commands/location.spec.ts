import assert from 'node:assert/strict';
import {describe, it, afterEach, beforeEach} from 'node:test';

import sinon from 'sinon';

import type {XCUITestDriverOpts} from '../../../lib/capabilities/types.js';
import {RealDevice} from '../../../lib/device/real-device-management.js';
import {XCUITestDriver} from '../../../lib/driver.js';

describe('location commands', function () {
  const udid = '1234';

  let driver: XCUITestDriver;
  let proxySpy: sinon.SinonStub;

  afterEach(function () {
    proxySpy.reset();
  });

  describe('getGeoLocation', function () {
    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      proxySpy = sinon.stub(driver, 'proxyCommand');
    });

    afterEach(function () {
      proxySpy.reset();
    });

    it('should be authorizationStatus !== 3', async function () {
      proxySpy.withArgs('/wda/device/location', 'GET').resolves({authorizationStatus: 0, latitude: 0, longitude: 0});

      await assert.rejects(driver.getGeoLocation(), /Location service must be/);
    });

    it('should be authorizationStatus === 3', async function () {
      proxySpy.withArgs('/wda/device/location', 'GET').resolves({
        authorizationStatus: 3,
        latitude: -100.395050048828125,
        longitude: 100.09922650538002,
        altitude: 26.267269134521484,
      });

      assert.deepStrictEqual(await driver.getGeoLocation(), {
        altitude: 26.267269134521484,
        latitude: -100.395050048828125,
        longitude: 100.09922650538002,
      });
    });
  });

  describe('setLocation', function () {
    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      proxySpy = sinon.stub(driver, 'proxyCommand');
    });

    afterEach(function () {
      driver = new XCUITestDriver({} as any);
      proxySpy.reset();
    });

    it('should fail when location object is wrong', async function () {
      await assert.rejects(driver.setGeoLocation({}), /latitude should be set/);
    });

    describe('on real device', function () {
      beforeEach(function () {
        driver.opts.udid = udid;
        driver._device = new RealDevice('123', {} as XCUITestDriverOpts);
      });

      it('should not support setting a location when no platform version', async function () {
        await assert.rejects(driver.setGeoLocation({latitude: 1.234, longitude: 2.789}), /iOS\/tvOS 17 or newer/);
        assert.strictEqual(proxySpy.called, false);
      });

      it('should not support setting a location for lower than platform version 17', async function () {
        driver.opts.platformVersion = '16.4.5';
        await assert.rejects(driver.setGeoLocation({latitude: 1.234, longitude: 2.789}), /iOS\/tvOS 17 or newer/);
        assert.strictEqual(proxySpy.called, false);
      });

      it('should use mobileSetSimulatedLocation to set a location for over platform version 17', async function () {
        const locationRequest = {latitude: 1.234, longitude: 2.789};
        driver.opts.platformVersion = '17.0.0';
        proxySpy
          .withArgs('/wda/simulatedLocation', 'POST', locationRequest)
          .resolves({value: null, sessionId: 'session-id'});

        const result = await driver.setGeoLocation(locationRequest);

        assert.strictEqual(proxySpy.firstCall.args[0], '/wda/simulatedLocation');
        assert.strictEqual(proxySpy.firstCall.args[1], 'POST');
        assert.deepStrictEqual(proxySpy.firstCall.args[2], locationRequest);
        assert.deepStrictEqual(result, {latitude: 1.234, longitude: 2.789, altitude: 0});
      });

      it('should ignore the altitude for over platform version 17', async function () {
        driver.opts.platformVersion = '17.0.0';
        proxySpy.resolves({value: null, sessionId: 'session-id'});
        const warnSpy = sinon.spy(driver.log, 'warn');
        try {
          for (const altitude of [2106.5, 'N/A']) {
            const result = await driver.setGeoLocation({latitude: 1.234, longitude: 2.789, altitude} as any);
            assert.deepStrictEqual(proxySpy.lastCall.args, [
              '/wda/simulatedLocation',
              'POST',
              {latitude: 1.234, longitude: 2.789},
            ]);
            assert.deepStrictEqual(result, {latitude: 1.234, longitude: 2.789, altitude: 0});
          }
          assert.strictEqual(warnSpy.callCount, 2);
          assert.match(warnSpy.firstCall.args[0], /altitude value is only supported on simulators/);
        } finally {
          warnSpy.restore();
        }
      });

      it('should not validate or log the altitude for lower than platform version 17', async function () {
        driver.opts.platformVersion = '16.4.5';
        const warnSpy = sinon.spy(driver.log, 'warn');
        try {
          await assert.rejects(
            driver.setGeoLocation({latitude: 1.234, longitude: 2.789, altitude: 'N/A'} as any),
            /iOS\/tvOS 17 or newer/,
          );
          assert.strictEqual(warnSpy.called, false);
          assert.strictEqual(proxySpy.called, false);
        } finally {
          warnSpy.restore();
        }
      });

      it('should use mobileSetSimulatedLocation to set a location for over platform version 17 with exception', async function () {
        const locationRequest = {latitude: 1.234, longitude: 2.789};
        driver.opts.platformVersion = '17.0.0';
        proxySpy.withArgs('/wda/simulatedLocation', 'POST', locationRequest).throws('An error in proxying the request');

        await assert.rejects(driver.setGeoLocation(locationRequest), /An error in proxying the request/);

        assert.strictEqual(proxySpy.firstCall.args[0], '/wda/simulatedLocation');
        assert.strictEqual(proxySpy.firstCall.args[1], 'POST');
        assert.deepStrictEqual(proxySpy.firstCall.args[2], locationRequest);
      });
    });

    describe('on simulator', function () {
      let deviceSetLocationSpy: sinon.SinonSpy;
      beforeEach(function () {
        deviceSetLocationSpy = sinon.spy();
        driver.isSimulator = () => true;
        driver._device = {
          setGeolocation: deviceSetLocationSpy,
        } as any;
      });
      afterEach(function () {
        deviceSetLocationSpy.resetHistory();
      });
      it('should set string coordinates', async function () {
        await driver.setGeoLocation({latitude: '1.234', longitude: '2.789'} as any);
        assert.strictEqual(deviceSetLocationSpy.firstCall.args[0], '1.234');
        assert.strictEqual(deviceSetLocationSpy.firstCall.args[1], '2.789');
      });
      it('should set number coordinates', async function () {
        await driver.setGeoLocation({latitude: 1, longitude: -2});
        assert.strictEqual(deviceSetLocationSpy.firstCall.args[0], '1');
        assert.strictEqual(deviceSetLocationSpy.firstCall.args[1], '-2');
      });
      it('should not pass the altitude if it is not provided', async function () {
        const result = await driver.setGeoLocation({latitude: 1, longitude: -2});
        assert.deepStrictEqual(deviceSetLocationSpy.firstCall.args, ['1', '-2', undefined]);
        assert.deepStrictEqual(result, {latitude: 1, longitude: -2, altitude: 0});
      });
      it('should not pass a blank altitude', async function () {
        const result = await driver.setGeoLocation({latitude: 1, longitude: -2, altitude: ' '} as any);
        assert.deepStrictEqual(deviceSetLocationSpy.firstCall.args, ['1', '-2', undefined]);
        assert.deepStrictEqual(result, {latitude: 1, longitude: -2, altitude: 0});
      });
      it('should set the altitude', async function () {
        const result = await driver.setGeoLocation({latitude: 1.5, longitude: -2.5, altitude: 2106.5});
        assert.deepStrictEqual(deviceSetLocationSpy.firstCall.args, ['1.5', '-2.5', 2106.5]);
        assert.deepStrictEqual(result, {latitude: 1.5, longitude: -2.5, altitude: 2106.5});
      });
      it('should set zero, negative and string altitudes', async function () {
        assert.deepStrictEqual(await driver.setGeoLocation({latitude: 1, longitude: 2, altitude: 0}), {
          latitude: 1,
          longitude: 2,
          altitude: 0,
        });
        assert.deepStrictEqual(deviceSetLocationSpy.lastCall.args, ['1', '2', 0]);
        await driver.setGeoLocation({latitude: 1, longitude: 2, altitude: '-415.25'} as any);
        assert.deepStrictEqual(deviceSetLocationSpy.lastCall.args, ['1', '2', -415.25]);
      });
      it('should fail when the altitude is not a number', async function () {
        await assert.rejects(
          driver.setGeoLocation({latitude: 1, longitude: 2, altitude: 'high'} as any),
          /altitude must be a number/,
        );
        assert.strictEqual(deviceSetLocationSpy.called, false);
      });
    });
  });
});
