import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('geolocation commands', function () {
  let driver: XCUITestDriver;
  let proxyStub: sinon.SinonStub;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    proxyStub = sinon.stub(driver, 'proxyCommand');
  });

  afterEach(function () {
    sinon.restore();
  });

  it('mobileGetSimulatedLocation should proxy GET /wda/simulatedLocation', async function () {
    proxyStub.withArgs('/wda/simulatedLocation', 'GET').resolves({latitude: 37.7749, longitude: -122.4194});

    const result = await driver.mobileGetSimulatedLocation();

    assert.deepStrictEqual(result, {latitude: 37.7749, longitude: -122.4194});
    assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/simulatedLocation', 'GET'), true);
  });

  it('mobileGetSimulatedLocation should return null coordinates when unset', async function () {
    proxyStub.withArgs('/wda/simulatedLocation', 'GET').resolves({latitude: null, longitude: null});

    const result = await driver.mobileGetSimulatedLocation();

    assert.deepStrictEqual(result, {latitude: null, longitude: null});
  });

  it('mobileSetSimulatedLocation should proxy POST /wda/simulatedLocation with coordinates', async function () {
    proxyStub.resolves();

    await driver.mobileSetSimulatedLocation(35.6762, 139.6503);

    assert.strictEqual(
      proxyStub.calledOnceWithExactly('/wda/simulatedLocation', 'POST', {latitude: 35.6762, longitude: 139.6503}),
      true,
    );
  });

  it('mobileResetSimulatedLocation should proxy DELETE /wda/simulatedLocation', async function () {
    proxyStub.resolves();

    await driver.mobileResetSimulatedLocation();

    assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/simulatedLocation', 'DELETE'), true);
  });
});
