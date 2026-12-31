import assert from 'node:assert/strict';
import {describe, it, before, after, beforeEach, afterEach} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import {util} from 'appium/support.js';
import {retryInterval} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {getUICatalogCaps, PLATFORM_VERSION} from '../desired.js';
import {PREDICATE_SEARCH, CLASS_CHAIN_SEARCH} from '../helpers/element.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';

const TEST_PAUSE_DURATION = 500;

const PV_ABOVE_13 = util.compareVersions(PLATFORM_VERSION, '>=', '13.0');

describe('XCUITestDriver - find -', function () {
  let driver: Browser;

  before(async function () {
    const uiCatalogCaps = await getUICatalogCaps();
    driver = await initSession(uiCatalogCaps);
  }, SESSION_TEST_OPTIONS);
  after(async function () {
    await deleteSession();
  });

  describe('basics', function () {
    let el1: any;
    before(async function () {
      el1 = await driver.$('~Buttons');
      assert.ok(el1.elementId);
    });
    it('should find an element within descendants', async function () {
      const el2 = await el1.$('XCUIElementTypeStaticText');
      assert.ok((await el2.getAttribute('name')).includes('Buttons'));
    });

    it('should not find elements not within itself', async function () {
      const els = await el1.$$('XCUIElementTypeNavigationBar');
      assert.strictEqual(els.length, 0);
    });
  });

  describe('by id', function () {
    it('should find a single element by accessibility id', async function () {
      const els = await driver.$$('~Alert Views');
      assert.strictEqual(els.length, 1);
      assert.strictEqual(await els[0].getAttribute('label'), 'Alert Views');
    });
  });

  describe('by xpath', function () {
    before(async function () {
      // before anything, try to go back
      // otherwise the tests will fail erroneously
      await driver.back();

      // and make sure we are at the top of the page
      try {
        await driver.execute('mobile: scroll', {direction: 'up'});
      } catch {}
    });
    beforeEach(async function () {
      // go into the right page
      await retryInterval(10, 500, async () => {
        await driver.$('~Buttons').click();

        assert.ok(((await driver.$$('~Button')).length as unknown as number) >= 1);
      });
    });
    afterEach(async function () {
      await driver.back();
    });

    it('should search an extended path by descendant', async function () {
      const els = await driver.$$('//XCUIElementTypeTable//XCUIElementTypeButton');
      const texts = await Promise.all([...els].map((el) => el.getAttribute('name')));
      assert.ok(!texts.includes('UICatalog'));
      assert.ok(!texts.includes('UIKitCatalog'));
      assert.ok(texts.includes('X Button'));
    });

    it('should filter by partial text', async function () {
      const el = await driver.$(`//XCUIElementTypeTable//XCUIElementTypeButton[contains(@name, 'X')]`);
      assert.strictEqual(await el.getAttribute('name'), 'X Button');
    });
  });

  describe('by accessibility id', function () {
    it('should find an element beneath another element', async function () {
      const el1 = await driver.$('XCUIElementTypeTable');
      const el2 = await el1.$('~Alert Views');
      assert.ok(el2.elementId);
    });
  });

  describe('by class name', function () {
    afterEach(async function () {
      await driver.back();
    });
    it('should return all image elements with internally generated ids', async function () {
      await driver.$('~Image View').click();

      const els = await driver.$$('XCUIElementTypeImage');
      assert.ok((els.length as unknown as number) > 0);
      for (const el of els) {
        assert.ok(el.elementId);
      }
    });
  });

  describe('duplicate text field', function () {
    before(async function () {
      try {
        const el = await driver.$('~Text Fields');
        await driver.execute('mobile: scroll', {element: el.elementId, toVisible: true});
      } catch {}
    });
    afterEach(async function () {
      await driver.back();
    });

    after(async function () {
      // make sure we scroll back so as not to mess up subsequent tests
      const el = await driver.$('~Alert Views');
      await driver.execute('mobile: scroll', {element: el.elementId, toVisible: true});
    });

    it('should find only one element per text field', async function () {
      await driver.$('~Text Fields').click();

      const els = await driver.$$('XCUIElementTypeTextField');
      assert.strictEqual(els.length, PV_ABOVE_13 ? 5 : 4);
    });
  });

  describe('by predicate string', function () {
    before(async function () {
      // if we don't pause, WDA freaks out sometimes, especially on fast systems
      await delay(TEST_PAUSE_DURATION);
    });
    it('should find invisible elements', async function () {
      const els = await driver.$$(`${PREDICATE_SEARCH}:visible = 0`);
      assert.ok((els.length as unknown as number) > 0);
    });

    it('should find elements that end in the word "View" in the name', async function () {
      const els = await driver.$$(`${PREDICATE_SEARCH}:wdName LIKE '* View'`);
      assert.ok((els.length as unknown as number) > 1);
    });
  });

  describe('by class chain', function () {
    before(async function () {
      await delay(TEST_PAUSE_DURATION);
    });
    it('should find child elements', async function () {
      const els = await driver.$$(`${CLASS_CHAIN_SEARCH}:XCUIElementTypeWindow/*`);
      assert.ok((els.length as unknown as number) > 0);
    });

    it('should find elements with negative index', async function () {
      const els = await driver.$$(`${CLASS_CHAIN_SEARCH}:XCUIElementTypeWindow/*[-1]`);
      assert.strictEqual(els.length, 1);
    });
  });

  describe('by css selector', function () {
    before(async function () {
      await delay(TEST_PAUSE_DURATION);
    });

    it('should find elements with negative index', async function () {
      const els = await driver.$$('window > *:nth-child(-1)');
      assert.strictEqual(els.length, 1);
    });

    it('should work with a nested CSS selector', async function () {
      const imageViewButtons = await driver.$$('cell > staticText[value="Image View"]');
      assert.strictEqual(imageViewButtons.length, 1);
    });
  });

  describe('magic scrollable descendents xpath', function () {
    it('should find any scrollable elements', async function () {
      const els = await driver.$$('//*[@scrollable="true"]');
      assert.strictEqual(els.length, 1);
      assert.strictEqual(await els[0].getAttribute('type'), 'XCUIElementTypeTable');
    });
  });
});
