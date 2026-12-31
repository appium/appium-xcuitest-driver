import assert from 'node:assert/strict';
import {describe, it, before, after, beforeEach, afterEach} from 'node:test';

import {retryInterval} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {getUICatalogCaps} from '../desired.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';

describe('XCUITestDriver - elements -', function () {
  let driver: Browser;

  before(async function () {
    const uiCatalogCaps = await getUICatalogCaps();
    driver = await initSession(uiCatalogCaps);
  }, SESSION_TEST_OPTIONS);
  after(async function () {
    await deleteSession();
  });

  describe('reads', function () {
    it('should get the text, name, visibility and rect of an element', async function () {
      const el = await driver.$('~Buttons');
      assert.strictEqual(await el.getText(), 'Buttons', 'text');
      assert.strictEqual(await el.getTagName(), 'XCUIElementTypeStaticText', 'tag name');
      assert.strictEqual(await el.isDisplayed(), true, 'displayed');

      const loc = await el.getLocation();
      assert.ok(loc.x && loc.y, `location should be non-zero: ${JSON.stringify(loc)}`);
      const size = await el.getSize();
      assert.ok(size.width && size.height, `size should be non-zero: ${JSON.stringify(size)}`);

      // elements must not get mixed up: a sibling further down has the same x and a larger y
      const loc1 = await driver.$('~Date Picker').getLocation();
      const loc2 = await driver.$('~Image View').getLocation();
      assert.strictEqual(loc1.x, loc2.x, 'sibling elements should share x');
      assert.ok(loc1.y < loc2.y, 'Date Picker should be above Image View');
    });

    it('should get the displayed status for an undisplayed element', async function () {
      // this value is invisible in the view
      const el = await driver.$('~Horizontal scroll bar, 1 page');
      assert.strictEqual(await el.isDisplayed(), false);
    });
  });

  describe('touch click', function () {
    it('should click an element', async function () {
      await retryInterval(10, 500, async function () {
        await driver.$('~Buttons').click();
        assert.ok(((await driver.$$('XCUIElementTypeButton')).length as unknown as number) > 4);
        await driver.back();
      });
    });
  });

  describe('interactions', function () {
    describe('text fields', function () {
      const text1 = 'bunchoftext';
      const secureText = '•'.repeat(text1.length);
      const phText = 'Placeholder text';

      beforeEach(async function () {
        const el = await retryInterval(10, 500, async function () {
          return await driver.$('~Text Fields');
        });
        await driver.execute('mobile: scroll', {element: el!.elementId, toVisible: true});
        await el!.click();
      });
      afterEach(async function () {
        await driver.back();
      });

      it('should type in and clear a text field', async function () {
        const el = await driver.$('XCUIElementTypeTextField');
        await el.setValue(text1);
        assert.strictEqual(await el.getText(), text1, 'typed text');

        await el.clearValue();
        assert.strictEqual(await el.getText(), phText, 'text after clear should be the placeholder');
      });

      it('should type in and clear a secure text field', async function () {
        const el = await driver.$('XCUIElementTypeSecureTextField');
        await el.setValue(text1);
        assert.strictEqual(await el.getText(), secureText, 'secure text should be masked');

        await el.clearValue();
        assert.strictEqual(await el.getText(), phText, 'text after clear should be the placeholder');
      });

      it('should type a backspace', async function () {
        const el = await driver.$('XCUIElementTypeTextField');
        await driver.elementSendKeys(await el.elementId, '0123456789');
        assert.strictEqual(await el.getText(), '012345678');
      });

      it('should be able to send text to the active element', async function () {
        const el = await driver.$('XCUIElementTypeTextField');
        // make sure the keyboard is up
        await el.click();

        const actions = [
          // Selenium clients generate below code for `driver.action.send_keys('a').perform`.
          {
            type: 'pointer',
            id: 'touch',
            actions: [
              {type: 'pause', duration: 0},
              {type: 'pause', duration: 0},
              {type: 'pause', duration: 0},
              {type: 'pause', duration: 0},
              {type: 'pause', duration: 0},
              {type: 'pause', duration: 0},
            ],
          },
          {
            type: 'key',
            id: 'keyboard',
            actions: [
              {type: 'keyDown', value: 'h'},
              {type: 'keyUp', value: 'h'},
              {type: 'keyDown', value: 'i'},
              {type: 'keyUp', value: 'i'},
              {type: 'keyDown', value: 'あ'},
              {type: 'keyUp', value: 'あ'},
            ],
          },
        ];
        await driver.performActions(actions);

        assert.strictEqual(await el.getText(), 'hiあ');
      });
    });

    describe('picker wheel', function () {
      beforeEach(async function () {
        await driver.$('~Picker View').click();
      });

      afterEach(async function () {
        await driver.back();
      });

      it('should be able to set the value', async function () {
        const wheels = await driver.$$('XCUIElementTypePickerWheel');

        const values = [65, 205, 120];
        for (let i = 0; i < 3; i++) {
          const wheel = wheels[i];

          let value = await wheel.getAttribute('value');
          assert.strictEqual(parseInt(value!, 10), values[i]);

          await wheel.setValue(150);

          value = await wheel.getAttribute('value');
          assert.strictEqual(parseInt(value!, 10), 150);
        }
      });
    });
  });
});
