import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('keychains commands', function () {
  let driver: XCUITestDriver;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
  });

  afterEach(function () {
    sinon.restore();
  });

  it('should clear keychains on a simulator', async function () {
    const clearKeychains = sinon.stub().resolves();
    sinon.stub(driver, 'isSimulator').returns(true);
    sinon.stub(driver, 'device').get(() => ({clearKeychains}));

    await driver.mobileClearKeychains();

    assert.strictEqual(clearKeychains.calledOnce, true);
  });

  it('should reject on a real device', async function () {
    sinon.stub(driver, 'isSimulator').returns(false);

    await assert.rejects(driver.mobileClearKeychains(), /only be performed on Simulator/);
  });
});
