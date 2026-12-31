import assert from 'node:assert/strict';
import {describe, it, before, after, type TestContext} from 'node:test';

import type {Browser} from 'webdriverio';

import {isIosVersionAtLeast, getUICatalogCaps} from '../desired.js';
import {ciSkip} from '../helpers/ci.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';

describe('XCUITestDriver - basics -', function () {
  let driver: Browser;

  before(async function () {
    const uiCatalogCaps = await getUICatalogCaps();
    driver = await initSession(uiCatalogCaps);
  }, SESSION_TEST_OPTIONS);
  after(async function () {
    await deleteSession();
  });

  it('should allow opting into clear text verification on iOS', async function () {
    assert.strictEqual((await driver.getSettings()).verifyClearText, false);
    try {
      await driver.updateSettings({verifyClearText: true});
      assert.strictEqual((await driver.getSettings()).verifyClearText, true);
    } finally {
      await driver.updateSettings({verifyClearText: false});
    }
    assert.strictEqual((await driver.getSettings()).verifyClearText, false);
  });

  it('should get a page source with a full element tree', async function () {
    const src = await driver.getPageSource();
    assert.strictEqual(typeof src, 'string');
    assert.ok(src.includes('<AppiumAUT>'), 'source should contain <AppiumAUT>');
    assert.ok(src.includes('<XCUIElementTypeApplication'), 'source should contain the application element');
    assert.ok(!src.includes('AX error'), 'source should not contain XCTest AX errors');
  });

  it('should get an app screenshot', async function () {
    const screenshot = await driver.takeScreenshot();
    assert.ok(screenshot);
    assert.strictEqual(typeof screenshot, 'string');

    // make sure WDA didn't crash, by using it again
    const els = await driver.$$('~Alert Views');
    assert.strictEqual(els.length, 1);
  });

  it('should get system logs', async function () {
    const logs = await driver.getLogs('syslog');
    assert.ok(Array.isArray(logs), 'syslog should be an array');
  });

  it(
    'should be able to interact with an element in LANDSCAPE',
    {skip: ciSkip('rotation is slow on CI runners')},
    async function () {
      try {
        await driver.setOrientation('LANDSCAPE');
        assert.strictEqual(await driver.getOrientation(), 'LANDSCAPE');

        await driver.$('#Buttons').click();
        await assert.doesNotReject(
          driver.findElement('css selector', '#Button'),
          'a button should be found after tapping in LANDSCAPE',
        );
        await driver.back();
      } finally {
        await driver.setOrientation('PORTRAIT').catch(() => {});
      }
    },
  );

  it('should properly lock and unlock the device', async function (ctx: TestContext) {
    if (isIosVersionAtLeast('27.0')) {
      // WDA's IOHID-based lock workaround for iOS 27 (commit 64be2388) is not
      // reliably locking the screen within its (WDA-internal, non-configurable)
      // 5s timeout yet.
      return ctx.skip();
    }
    try {
      await driver.lock();
      assert.strictEqual(await driver.isLocked(), true);
    } finally {
      await driver.unlock();
    }
    assert.strictEqual(await driver.isLocked(), false);
  });
});
