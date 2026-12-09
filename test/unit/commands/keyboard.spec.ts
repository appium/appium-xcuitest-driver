import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('keyboard commands', function () {
  let driver: XCUITestDriver;
  let sandbox: sinon.SinonSandbox;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    driver.sessionId = 'session-id';
    driver.implicitWaitMs = 700;
    sandbox = sinon.createSandbox();
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('hideKeyboard', function () {
    const route = XCUITestDriver.newMethodMap['/session/:sessionId/appium/device/hide_keyboard'].POST;

    /** Calls the command the way the route does: the payload arguments, then the session id. */
    async function hideKeyboardWith(payload: Record<string, unknown>): Promise<boolean> {
      const args = route.payloadParams.makeArgs(payload);
      return await driver.hideKeyboard(...args, 'session-id');
    }

    it('should dismiss the keyboard with the given key and done', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      assert.strictEqual(await hideKeyboardWith({strategy: 'pressKey', key: 'Return'}), true);

      assert.deepStrictEqual(proxy.args, [['/wda/keyboard/dismiss', 'POST', {keyNames: ['Return', 'done']}]]);
    });

    it('should pass every given key as a string and leave out the session id', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      await hideKeyboardWith({key: 'Return', keyCode: 13, keyName: 'Go'});

      assert.deepStrictEqual(proxy.firstCall.args[2], {keyNames: ['Return', '13', 'Go', 'done']});
    });

    it('should dismiss the keyboard with done when no key is given', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      await hideKeyboardWith({});

      assert.deepStrictEqual(proxy.firstCall.args[2], {keyNames: ['done']});
    });
  });

  describe('mobile: hideKeyboard', function () {
    it('should add done to the given keys', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      await driver.execute('mobile: hideKeyboard', [{keys: ['Return']}]);

      assert.deepStrictEqual(proxy.args, [['/wda/keyboard/dismiss', 'POST', {keyNames: ['Return', 'done']}]]);
    });

    it('should not repeat done when it is one of the given keys', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      await driver.execute('mobile: hideKeyboard', [{keys: ['done', 'Return']}]);

      assert.deepStrictEqual(proxy.firstCall.args[2], {keyNames: ['done', 'Return']});
    });

    it('should dismiss the keyboard with done when no keys are given', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      await driver.execute('mobile: hideKeyboard', []);

      assert.deepStrictEqual(proxy.firstCall.args[2], {keyNames: ['done']});
    });
  });

  describe('isKeyboardShown', function () {
    it('should return false without waiting for the implicit timeout when the keyboard is hidden', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').rejects(new Error('no such element'));

      assert.strictEqual(await driver.isKeyboardShown(), false);

      assert.strictEqual(proxy.callCount, 1, `expected a single lookup, got ${proxy.callCount}`);
      assert.strictEqual(driver.implicitWaitMs, 700);
    });

    it('should return true when the keyboard is shown', async function () {
      sandbox.stub(driver, 'proxyCommand').resolves({ELEMENT: 'keyboard'});

      assert.strictEqual(await driver.isKeyboardShown(), true);
      assert.strictEqual(driver.implicitWaitMs, 700);
    });

    it('should look up the keyboard by its class name', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves({ELEMENT: 'keyboard'});

      assert.strictEqual(await driver.execute('mobile: isKeyboardShown', []), true);

      assert.deepStrictEqual(proxy.firstCall.args, [
        '/element',
        'POST',
        {using: 'class name', value: 'XCUIElementTypeKeyboard'},
      ]);
    });
  });

  describe('mobile: keys', function () {
    const keys = ['h', {key: 'XCUIKeyboardKeyDelete', modifierFlags: 1 << 1}];

    it('should type the keys into the given element', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      await driver.execute('mobile: keys', [{keys, elementId: 'element-id'}]);

      assert.deepStrictEqual(proxy.args, [['/wda/element/element-id/keyboardInput', 'POST', {keys}]]);
    });

    it('should type the keys into the application when no element is given', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      await driver.execute('mobile: keys', [{keys}]);

      assert.deepStrictEqual(proxy.args, [['/wda/element/0/keyboardInput', 'POST', {keys}]]);
    });

    it('should require the keys', async function () {
      const proxy = sandbox.stub(driver, 'proxyCommand').resolves();

      await assert.rejects(driver.execute('mobile: keys', [{elementId: 'element-id'}]), /keys/);

      assert.strictEqual(proxy.notCalled, true);
    });
  });
});
