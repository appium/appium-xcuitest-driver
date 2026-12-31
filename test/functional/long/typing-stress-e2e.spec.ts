import assert from 'node:assert/strict';
import {describe, it, before, after, afterEach} from 'node:test';

import {retryInterval} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {getUICatalogCaps, amendCapabilities} from '../desired.js';
import {IS_CI} from '../helpers/ci.js';
import {PREDICATE_SEARCH} from '../helpers/element.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';

// Regression guard for dropped/garbled characters when typing fast (maxTypingFrequency, #401/#416).
// 15 rounds of a longer, varying string stress the throttle about as well as the old 100 short ones.
const TYPING_ROUNDS = IS_CI ? 15 : 10;
const ROUNDS_PER_TEST = 5;

describe('XCUITestDriver - long tests', function () {
  let driver: Browser;

  before(async function () {
    const uiCatalogCaps = await getUICatalogCaps();
    const caps = amendCapabilities(uiCatalogCaps, {'appium:maxTypingFrequency': 20});
    driver = await initSession(caps);
  }, SESSION_TEST_OPTIONS);
  after(async function () {
    await deleteSession();
  });

  describe('typing', function () {
    const textField = () => driver.$(`${PREDICATE_SEARCH}:type == 'XCUIElementTypeTextField'`);

    before(async function () {
      const tfEl = await driver.$('~Text Fields');
      await driver.execute('mobile: scroll', {element: tfEl, toVisible: true});
      await tfEl.click();

      // wait for there to be text fields present
      await retryInterval(10, 1000, async function () {
        await (await textField()).clearValue();
      });
    });

    afterEach(async function () {
      await (await textField()).clearValue();
    });

    for (let first = 0; first < TYPING_ROUNDS; first += ROUNDS_PER_TEST) {
      const last = Math.min(first + ROUNDS_PER_TEST, TYPING_ROUNDS);
      it(`should not fail in typing (rounds #${first + 1}-${last})`, async function () {
        const el = await textField();
        for (let i = first; i < last; i++) {
          // Varies per round so a dropped or repeated key cannot go unnoticed
          const text = `bunchoftext-${i}-${'abcdefghij'.repeat(2)}`;
          await el.clearValue();
          await el.setValue(text);
          assert.ok((await el.getValue()).includes(text), `round #${i + 1}`);
        }
      });
    }
  });
});
