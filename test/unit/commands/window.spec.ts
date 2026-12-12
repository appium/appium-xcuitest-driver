import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('window commands', function () {
  describe('setWindow', function () {
    function createDriver(isWebContext: boolean) {
      const driver = new XCUITestDriver({} as any);
      const switchToWindow = sinon.stub().resolves();
      sinon.stub(driver, 'isWebContext').returns(isWebContext);
      sinon.stub(driver, '_webExecutionBackend').get(() => ({switchToWindow}));
      return {driver, switchToWindow};
    }

    it('switches through the web backend, passing the skipReadyCheck flag along', async function () {
      const {driver, switchToWindow} = createDriver(true);

      await driver.setWindow('page-1', true);

      sinon.assert.calledOnceWithExactly(switchToWindow, 'page-1', true);
    });

    it('reports an unknown window as NoSuchWindowError', async function () {
      const {driver, switchToWindow} = createDriver(true);
      switchToWindow.rejects(new errors.NoSuchContextError());

      await assert.rejects(driver.setWindow('noexistman'), errors.NoSuchWindowError);
    });

    it('rethrows any other error unchanged', async function () {
      const {driver, switchToWindow} = createDriver(true);
      const err = new Error('boom');
      switchToWindow.rejects(err);

      await assert.rejects(driver.setWindow('page-1'), (e) => e === err);
    });

    it('does nothing in the native context', async function () {
      const {driver, switchToWindow} = createDriver(false);

      await driver.setWindow('anything');

      sinon.assert.notCalled(switchToWindow);
    });
  });
});
