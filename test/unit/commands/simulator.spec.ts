import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('simulator commands', function () {
  let driver: XCUITestDriver;
  let sandbox: sinon.SinonSandbox;
  let device: Record<string, sinon.SinonStub>;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    driver = new XCUITestDriver({} as any);
    device = {
      run: sandbox.stub().resolves(),
      setReduceMotion: sandbox.stub().resolves(),
      setReduceTransparency: sandbox.stub().resolves(),
      setAutoFillPasswords: sandbox.stub().resolves(),
    };
    (driver as any)._device = device;
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('initSimulator', function () {
    beforeEach(function () {
      sandbox.stub(driver, 'startSim').resolves();
    });

    for (const [cap, setter] of [
      ['reduceMotion', 'setReduceMotion'],
      ['reduceTransparency', 'setReduceTransparency'],
      ['autoFillPasswords', 'setAutoFillPasswords'],
    ] as const) {
      for (const value of [true, false]) {
        it(`should pass ${cap}=${value} to ${setter}`, async function () {
          (driver.opts as any)[cap] = value;
          await driver.initSimulator();
          assert.strictEqual(device[setter].calledOnceWithExactly(value), true);
          // only the requested preference is touched
          for (const other of Object.keys(device).filter((name) => name.startsWith('set') && name !== setter)) {
            assert.strictEqual(device[other].called, false, other);
          }
        });
      }
    }

    it('should not change any preference if the capabilities are not set', async function () {
      await driver.initSimulator();
      assert.deepStrictEqual(
        Object.entries(device)
          .filter(([name]) => name.startsWith('set'))
          .map(([, stub]) => stub.callCount),
        [0, 0, 0],
      );
    });
  });

  describe('startSim', function () {
    for (const [orientation, expected] of [
      ['LANDSCAPE', {SimulatorWindowOrientation: 'LandscapeLeft', SimulatorWindowRotationAngle: 90}],
      ['landscape', {SimulatorWindowOrientation: 'LandscapeLeft', SimulatorWindowRotationAngle: 90}],
      ['PORTRAIT', {SimulatorWindowOrientation: 'Portrait', SimulatorWindowRotationAngle: 0}],
    ] as const) {
      it(`should set the window preferences for the '${orientation}' orientation`, async function () {
        (driver.opts as any).orientation = orientation;
        await driver.startSim();
        assert.strictEqual(device.run.calledOnce, true);
        assert.deepStrictEqual(device.run.firstCall.args[0].devicePreferences, expected);
      });
    }

    it('should not set the window orientation if no initial orientation is requested', async function () {
      await driver.startSim();
      assert.deepStrictEqual(device.run.firstCall.args[0].devicePreferences, {});
    });
  });
});
