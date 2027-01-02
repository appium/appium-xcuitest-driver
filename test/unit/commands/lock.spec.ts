import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';
import * as timersPromises from 'node:timers/promises';

import sinon from 'sinon';

import {HIDPageEvent, HIDUsageConsumerEvent} from '../../../lib/commands/hid-event.js';
import type {XCUITestDriver as Driver} from '../../../lib/driver.js';

const delayStub = sinon.stub().resolves();

mock.module('node:timers/promises', {
  namedExports: {
    ...timersPromises,
    setTimeout: delayStub,
  },
});

function importFresh(specifier: string) {
  return import(`${specifier}?mock=lock`);
}

const {XCUITestDriver} = await importFresh('../../../lib/driver.js');

describe('lock commands', function () {
  let driver: Driver;
  let proxyStub: sinon.SinonStub;
  let isSimulatorStub: sinon.SinonStub;

  beforeEach(function () {
    delayStub.resetHistory();
    driver = new XCUITestDriver({} as any);
    proxyStub = sinon.stub(driver, 'proxyCommand').resolves();
    isSimulatorStub = sinon.stub(driver, 'isSimulator').returns(false);
  });

  afterEach(function () {
    sinon.restore();
  });

  it('isLocked should proxy GET /wda/locked', async function () {
    proxyStub.withArgs('/wda/locked', 'GET').resolves(true);

    assert.strictEqual(await driver.isLocked(), true);
    assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/locked', 'GET'), true);
  });

  it('unlock should proxy POST /wda/unlock on non-Duo devices', async function () {
    await driver.unlock();

    assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/unlock', 'POST'), true);
  });

  it('lock should proxy POST /wda/lock and not unlock for omitted, zero, negative, blank, or non-finite seconds', async function () {
    const unlockSpy = sinon.spy(driver, 'unlock');
    for (const seconds of [
      undefined,
      null,
      0,
      -5,
      '0',
      '-2.5',
      'invalid',
      '',
      '   ',
      '0x10',
      '0b10',
      '0o10',
      true,
      NaN,
      Infinity,
      -Infinity,
    ]) {
      proxyStub.resetHistory();
      unlockSpy.resetHistory();
      delayStub.resetHistory();

      await driver.lock(seconds as any);

      assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/lock', 'POST'), true, `seconds=${String(seconds)}`);
      assert.strictEqual(delayStub.called, false, `should not delay for seconds=${String(seconds)}`);
      assert.strictEqual(unlockSpy.called, false, `should not unlock for seconds=${String(seconds)}`);
    }
  });

  it('lock should reject finite durations that overflow the 32-bit timer limit', async function () {
    await assert.rejects(driver.lock(2_147_484), {
      name: 'InvalidArgumentError',
    });
    assert.strictEqual(delayStub.called, false);
  });

  it('lock should delay by seconds * 1000 and then unlock', async function () {
    await driver.lock('2.5');

    assert.strictEqual(delayStub.calledOnceWithExactly(2500), true);
    assert.strictEqual(proxyStub.callCount, 2);
    assert.deepStrictEqual(proxyStub.firstCall.args, ['/wda/lock', 'POST']);
    assert.deepStrictEqual(proxyStub.secondCall.args, ['/wda/unlock', 'POST']);
  });

  describe('on a Duo simulator', function () {
    let locked: boolean;
    let pressHidButtonStub: sinon.SinonStub;

    beforeEach(function () {
      locked = false;
      isSimulatorStub.returns(true);
      driver.opts.platformName = 'iOS';
      pressHidButtonStub = sinon.stub().callsFake(async (_page: number, usage: number) => {
        if (usage === HIDUsageConsumerEvent.kHIDUsage_Csmr_Power) {
          locked = true;
        }
      });
      sinon.stub(driver, 'device').get(() => ({
        isDuo: async () => true,
        setSimulatedHingeAngle: async () => {},
        pressHidButton: pressHidButtonStub,
      }));
      proxyStub.withArgs('/wda/locked', 'GET').callsFake(async () => locked);
    });

    it('lock should skip pressing Power if the simulator is already locked', async function () {
      locked = true;
      await driver.lock();
      assert.strictEqual(pressHidButtonStub.called, false);
    });

    it('lock should press Power HID button until locked', async function () {
      await driver.lock();
      assert.strictEqual(
        pressHidButtonStub.calledOnceWithExactly(
          HIDPageEvent.kHIDPage_Consumer,
          HIDUsageConsumerEvent.kHIDUsage_Csmr_Power,
        ),
        true,
      );
    });

    it('unlock should retry the Menu HID button once if the first press does not unlock', async function () {
      const clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance']});
      try {
        locked = true;
        let menuPresses = 0;
        pressHidButtonStub.callsFake(async (_page: number, usage: number) => {
          if (usage === HIDUsageConsumerEvent.kHIDUsage_Csmr_Menu) {
            menuPresses++;
            if (menuPresses === 2) {
              locked = false;
            }
          }
        });

        const unlockPromise = driver.unlock();
        await clock.tickAsync(1200);
        await unlockPromise;

        assert.strictEqual(menuPresses, 2);
        assert.strictEqual(
          pressHidButtonStub.alwaysCalledWithExactly(
            HIDPageEvent.kHIDPage_Consumer,
            HIDUsageConsumerEvent.kHIDUsage_Csmr_Menu,
          ),
          true,
        );
      } finally {
        clock.restore();
      }
    });
  });
});
