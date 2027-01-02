import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';
import * as timersPromises from 'node:timers/promises';

import sinon from 'sinon';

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

  beforeEach(function () {
    delayStub.resetHistory();
    driver = new XCUITestDriver({} as any);
    proxyStub = sinon.stub(driver, 'proxyCommand').resolves();
    sinon.stub(driver, 'isSimulator').returns(false);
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

  it('lock should reject finite durations that overflow the 32-bit timer limit before locking', async function () {
    await assert.rejects(driver.lock(2_147_484), {
      name: 'InvalidArgumentError',
    });
    assert.strictEqual(proxyStub.called, false);
    assert.strictEqual(delayStub.called, false);
  });

  it('lock should delay by seconds * 1000 and then unlock', async function () {
    const unlockSpy = sinon.spy(driver, 'unlock');
    let resolveDelay!: () => void;
    let markDelayStarted!: () => void;
    const delayStarted = new Promise<void>((resolve) => {
      markDelayStarted = resolve;
    });
    const delayPromise = new Promise<void>((resolve) => {
      resolveDelay = resolve;
    });
    delayStub.callsFake(() => {
      markDelayStarted();
      return delayPromise;
    });

    try {
      const lockPromise = driver.lock('2.5');
      await delayStarted;

      assert.strictEqual(delayStub.calledOnceWithExactly(2500), true);
      assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/lock', 'POST'), true);
      assert.strictEqual(unlockSpy.called, false);
      assert.strictEqual(proxyStub.calledWithExactly('/wda/unlock', 'POST'), false);

      resolveDelay();
      await lockPromise;

      assert.strictEqual(unlockSpy.calledOnce, true);
      assert.strictEqual(proxyStub.callCount, 2);
      assert.deepStrictEqual(proxyStub.secondCall.args, ['/wda/unlock', 'POST']);
    } finally {
      delayStub.resetBehavior();
      delayStub.resolves();
    }
  });
});
