import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('condition inducer commands', function () {
  let driver: XCUITestDriver;
  let inducer: {
    list: sinon.SinonStub;
    enable: sinon.SinonStub;
    disable: sinon.SinonStub;
    close: sinon.SinonStub;
    isActive: sinon.SinonStub;
  };
  let dvt: {
    conditionInducer: {list: sinon.SinonStub; set: sinon.SinonStub; disable: sinon.SinonStub};
    dvtService: {close: sinon.SinonStub};
  };
  let startDVTService: sinon.SinonStub;
  let assertTunnelTier: sinon.SinonStub;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    driver._device = {udid: 'udid'} as any;
    inducer = {
      list: sinon.stub().resolves([]),
      enable: sinon.stub().resolves(true),
      disable: sinon.stub().resolves(true),
      close: sinon.stub().resolves(),
      isActive: sinon.stub().returns(true),
    };

    dvt = {
      conditionInducer: {
        list: sinon.stub().resolves([]),
        set: sinon.stub().resolves(),
        disable: sinon.stub().resolves(),
      },
      dvtService: {close: sinon.stub().resolves()},
    };
    startDVTService = sinon.stub().resolves(dvt);
    assertTunnelTier = sinon.stub().resolves();
    const requireTunnelService = sinon
      .stub()
      .callsFake(async (_feature: string, operation: (services: any) => Promise<any>) => operation({startDVTService}));
    Object.defineProperty(driver, 'remoteXPCFacade', {
      value: {assertTunnelTier, requireTunnelService},
      configurable: true,
    });
  });

  describe('simulator', function () {
    beforeEach(function () {
      sinon.stub(driver, 'isRealDevice').returns(false);
      driver._conditionInducer = inducer as any;
    });

    it('should reject listing condition inducers', async function () {
      await assert.rejects(driver.listConditionInducers(), /Condition inducer can only be performed on a real device/);
      assert.strictEqual(inducer.list.notCalled, true);
    });

    it('should reject enabling a condition inducer', async function () {
      await assert.rejects(
        driver.enableConditionInducer('SlowNetworkCondition', 'SlowNetwork3GGood'),
        /Condition inducer can only be performed on a real device/,
      );
      assert.strictEqual(inducer.enable.notCalled, true);
    });

    it('should reject disabling a condition inducer', async function () {
      await assert.rejects(
        driver.disableConditionInducer(),
        /Condition inducer can only be performed on a real device/,
      );
      assert.strictEqual(inducer.disable.notCalled, true);
    });
  });

  describe('real device', function () {
    beforeEach(function () {
      sinon.stub(driver, 'isRealDevice').returns(true);
    });

    it('should list conditions through the active inducer', async function () {
      const conditions = [{identifier: 'SlowNetworkCondition', profiles: []}];
      inducer.list.resolves(conditions);
      driver._conditionInducer = inducer as any;
      assert.deepStrictEqual(await driver.listConditionInducers(), conditions);
      assert.strictEqual(inducer.list.calledOnce, true);
      assert.strictEqual(startDVTService.notCalled, true);
    });

    it('should list conditions through a new DVT connection if no inducer is active', async function () {
      const conditions = [{identifier: 'SlowNetworkCondition', profiles: []}];
      dvt.conditionInducer.list.resolves(conditions);
      assert.deepStrictEqual(await driver.listConditionInducers(), conditions);
      assert.strictEqual(assertTunnelTier.calledOnce, true);
      assert.strictEqual(startDVTService.calledOnceWithExactly('udid'), true);
      assert.strictEqual(dvt.dvtService.close.calledOnce, true);
      assert.strictEqual(driver._conditionInducer, null);
    });

    it('should enable the profile and keep the inducer active', async function () {
      assert.strictEqual(await driver.enableConditionInducer('SlowNetworkCondition', 'SlowNetwork3GGood'), true);
      assert.strictEqual(dvt.conditionInducer.set.calledOnceWithExactly('SlowNetwork3GGood'), true);
      assert.strictEqual(driver._conditionInducer?.isActive(), true);
      assert.strictEqual(dvt.dvtService.close.notCalled, true);
    });

    it('should forget the inducer and close the connection if enabling fails', async function () {
      dvt.conditionInducer.set.rejects(new Error('boom'));
      await assert.rejects(
        driver.enableConditionInducer('SlowNetworkCondition', 'SlowNetwork3GGood'),
        /Condition inducer 'SlowNetwork3GGood' cannot be enabled: 'boom'/,
      );
      assert.strictEqual(driver._conditionInducer, null);
      assert.strictEqual(dvt.dvtService.close.calledOnce, true);
    });

    it('should not enable a second inducer while one is active', async function () {
      driver._conditionInducer = inducer as any;
      await assert.rejects(
        driver.enableConditionInducer('SlowNetworkCondition', 'SlowNetwork3GGood'),
        /already running/,
      );
      assert.strictEqual(startDVTService.notCalled, true);
      assert.strictEqual(driver._conditionInducer, inducer as any);
    });

    it('should replace an existing inducer that is no longer active', async function () {
      inducer.isActive.returns(false);
      driver._conditionInducer = inducer as any;
      assert.strictEqual(await driver.enableConditionInducer('SlowNetworkCondition', 'SlowNetwork3GGood'), true);
      assert.strictEqual(startDVTService.calledOnceWithExactly('udid'), true);
      assert.strictEqual(dvt.conditionInducer.set.calledOnceWithExactly('SlowNetwork3GGood'), true);
      assert.notStrictEqual(driver._conditionInducer, inducer as any);
      assert.strictEqual(driver._conditionInducer?.isActive(), true);
    });

    it('should return false when disabling without an active inducer', async function () {
      driver._conditionInducer = null;
      assert.strictEqual(await driver.disableConditionInducer(), false);
    });

    it('should disable, close and forget the active inducer', async function () {
      driver._conditionInducer = inducer as any;
      assert.strictEqual(await driver.disableConditionInducer(), true);
      assert.strictEqual(inducer.disable.calledOnce, true);
      assert.strictEqual(inducer.close.calledOnce, true);
      assert.strictEqual(driver._conditionInducer, null);
    });

    it('should return false and still close and forget the inducer if disabling fails', async function () {
      inducer.disable.resolves(false);
      driver._conditionInducer = inducer as any;
      assert.strictEqual(await driver.disableConditionInducer(), false);
      assert.strictEqual(inducer.close.calledOnce, true);
      assert.strictEqual(driver._conditionInducer, null);
    });

    it('should forget the inducer even if closing it throws', async function () {
      inducer.close.rejects(new Error('already closed'));
      driver._conditionInducer = inducer as any;
      assert.strictEqual(await driver.disableConditionInducer(), true);
      assert.strictEqual(inducer.close.calledOnce, true);
      assert.strictEqual(driver._conditionInducer, null);
    });
  });
});
