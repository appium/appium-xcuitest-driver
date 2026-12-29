import assert from 'node:assert/strict';
import {describe, it, before, after, beforeEach, afterEach} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {retryInterval} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {getUICatalogCaps} from '../desired.js';
import {ciSkip} from '../helpers/ci.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';

const BTN_OK_CNCL = 'Okay / Cancel';

describe('XCUITestDriver - gestures', function () {
  let driver: Browser;

  describe('dynamic gestures', function () {
    before(async function () {
      const uiCatalogCaps = await getUICatalogCaps();
      driver = await initSession(uiCatalogCaps);
    }, SESSION_TEST_OPTIONS);
    beforeEach(async function () {
      await driver.back();
      await retryInterval(5, 500, async function () {
        const el = await driver.$('~Alert Views');
        await driver.execute('mobile: scroll', {element: el, toVisible: true});
      });
    });
    after(async function () {
      await deleteSession();
    });
    afterEach(async function () {
      // wait a moment to allow anything to happen
      await delay(500);
    });

    it('should tap on the element with action', async function () {
      await driver.$('~Alert Views').click();
      const btn = await driver.$(`~${BTN_OK_CNCL}`);
      await btn.waitForExist({timeout: 500});

      await driver.action('pointer').move({origin: btn}).down().pause(100).up().perform();

      // the tap opened a modal: its OK button exists and can be tapped to close it
      const ok = await driver.$('~OK');
      assert.strictEqual(await ok.isExisting(), true, 'the alert should be open after the tap');
      await retryInterval(5, 100, async () => {
        await driver.$('~OK').click();
      });
    });

    it('should double tap on an element', {skip: ciSkip('slow on CI runners')}, async function () {
      await driver.execute('mobile: scroll', {direction: 'down'});
      await driver.$('~Steppers').click();

      const stepper = await driver.$('~Increment');
      await retryInterval(10, 500, async () => {
        assert.strictEqual(await stepper.isExisting(), true);
      });
      await driver.action('pointer').move({origin: stepper}).down().pause(500).up().perform();
      await driver.action('pointer').move({origin: stepper}).down().pause(500).up().perform();

      const num = await driver.$('~2');
      await num.waitForExist({timeout: 5000});
      assert.strictEqual(await num.isExisting(), true, 'stepper value should be 2 after two taps');
    });
  });
});
