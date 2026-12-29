import assert from 'node:assert/strict';
import {describe, it, before, after, beforeEach, afterEach} from 'node:test';

import {retryInterval} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {getUICatalogCaps, isIosVersionAtLeast} from '../desired.js';
import {ciSkip} from '../helpers/ci.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';

// WDA's alert detection is currently unreliable on iOS 26+ (individual commands
// intermittently stall for minutes once an alert is showing), which is tracked
// separately upstream. Skip in CI until that's fixed rather than let it eat the
// whole suite's runtime.
describe(
  'XCUITestDriver - alerts -',
  {skip: isIosVersionAtLeast('26.0') && ciSkip('WDA alert detection stalls on iOS 26+')},
  function () {
    let driver: Browser;

    before(async function () {
      const uiCatalogCaps = await getUICatalogCaps();
      driver = await initSession(uiCatalogCaps);
    }, SESSION_TEST_OPTIONS);
    after(async function () {
      await deleteSession();
    });

    beforeEach(async function () {
      await retryInterval(10, 1000, async () => {
        const el = await driver.$('~Alert Views');
        await el.click();

        assert.strictEqual((await driver.$$('~Simple')).length, 1);
      });
    });
    afterEach(async function () {
      try {
        await driver.dismissAlert();
      } catch {}
      await driver.back();
    });

    it('should detect an alert, read its text and dismiss it', async function () {
      await driver.$('~Simple').click();

      // the alert opens asynchronously, so wait for it instead of sleeping
      let text = '';
      await retryInterval(10, 500, async () => {
        text = await driver.getAlertText();
      });
      assert.ok(text.includes('A Short Title Is Best'), `unexpected alert text: ${text}`);
      await driver.dismissAlert();
    });

    it('should be able to interact with a prompt with a text field', async function () {
      await driver.$('~Text Entry').click();
      await retryInterval(10, 500, async () => {
        await driver.getAlertText();
      });

      await driver.sendAlertText('hello world');

      const textField = await driver.$('XCUIElementTypeTextField');
      assert.strictEqual(await textField.getText(), 'hello world', 'alert text field should hold the sent text');

      // on some devices the keyboard obscures the buttons so no dismiss is possible
      await textField.setValue('\n');
    });

    it('should throw a NoAlertOpenError when no alert is open', async function () {
      // Assert on the W3C error name rather than the message text, since the
      // exact wording of the underlying "no such alert" error is dictated by
      // WDA and has changed across versions.
      const err = await driver.acceptAlert().catch((e) => e);
      assert.ok(err instanceof Error);
      assert.strictEqual(err.name, 'no such alert');
    });
  },
);
