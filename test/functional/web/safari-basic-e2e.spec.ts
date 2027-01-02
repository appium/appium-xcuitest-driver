import assert from 'node:assert/strict';
import {describe, it, before, after, beforeEach, afterEach} from 'node:test';

import {util} from 'appium/support.js';
import {retryInterval, waitForCondition} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {isEmpty} from '../../../lib/utils/index.js';
import {SAFARI_CAPS, amendCapabilities, isIosVersionBelow} from '../desired.js';
import {initSession, deleteSession} from '../helpers/session.js';
import {
  createGuineaPigServerSession,
  spinTitleEquals,
  openPage,
  resetWindows,
  guineaPigPage,
  guineaPigFramePage,
  guineaPigIframePage,
  doesIncludeCookie,
  doesNotIncludeCookie,
  newCookie,
  oldCookie1,
  oldCookie2,
} from './helpers/index.js';

const SCROLL_INTO_VIEW = `return arguments[0].scrollIntoView(true);`;
const GET_RIGHT_INNERHTML = `return document.body.innerHTML.indexOf('I am some page content') > 0`;
const GET_WRONG_INNERHTML = `return document.body.innerHTML.indexOf('I am not some page content') > 0`;
const GET_ELEM_BY_TAGNAME = `return document.getElementsByTagName('a');`;
const GET_ELEM_SYNC = `return document.getElementsByTagName('h1')[0].innerHTML;`;
const GET_ELEM_ASYNC = `arguments[arguments.length - 1](document.getElementsByTagName('h1')[0].innerHTML);`;

const FRAMESET_TITLE = 'Frameset guinea pig';
const IFRAME_FRAMESET_TITLE = 'Iframe guinea pig';
const SUB_FRAME_1_TITLE = 'Sub frame 1';
const SUB_FRAME_2_TITLE = 'Sub frame 2';
const SUB_FRAME_3_TITLE = 'Sub frame 3';

// wdio 10 dropped index-based frame switching
async function switchToFrameByIndex(driver: Browser, index: number): Promise<void> {
  await driver.switchFrame((await driver.$$('frame, iframe'))[index]);
}

// One Safari session shared by everything below. Keep it free of safariAllowPopups,
// autoClickAlertSelector and external URLs: a wedged popup/dialog cascades into every later test.
describe('Safari - basics -', function () {
  let driver: Browser;
  let baseUrl: string;
  const guineaPigServer = createGuineaPigServerSession();

  before(async function () {
    baseUrl = (await guineaPigServer.setup()).baseUrl;
    driver = await initSession(
      amendCapabilities(SAFARI_CAPS, {
        'appium:safariInitialUrl': guineaPigPage(baseUrl),
        // validates that blacklisted hostnames don't break anything
        'appium:safariIgnoreWebHostnames': 'www.yahoo.com,www.bing.com,www.google.com,about:blank',
        'appium:safariIgnoreFraudWarning': false,
        'appium:showSafariConsoleLog': true,
      }),
    );
  });

  after(async function () {
    await deleteSession();
    await guineaPigServer.teardown();
  });

  it('should get the current context and the full context list through mobile: getContexts', async function () {
    assert.ok(await driver.getContext());

    const ctxs = (await driver.executeScript('mobile: getContexts', [])) as unknown as {
      id: string;
      title: string;
      url: string;
    }[];
    const webviews = ctxs.filter((ctx) => ctx.id !== 'NATIVE_APP');
    assert.ok(webviews.length > 0);
    assert.ok(webviews.every((ctx) => util.hasValue(ctx.title) && util.hasValue(ctx.url)));
  });

  describe('elements', function () {
    beforeEach(async function () {
      await openPage(driver, guineaPigPage(baseUrl));
    });

    it('should find elements by various strategies', async function () {
      assert.ok(await driver.$('#i_am_an_id'));
      assert.ok(((await driver.$$('<a />')).length as unknown as number) >= 5);
      assert.strictEqual((await driver.$$('<blar />')).length, 0);

      const el = await driver.$('.border');
      assert.ok(await el.$('./form'));

      const options = await driver.$$('<option />');
      assert.strictEqual(options.length, 3);
      assert.strictEqual(await options[2].getAttribute('index'), '2');
    });

    it('should read element properties and state', async function () {
      const el = await driver.$('#i_am_an_id');
      assert.strictEqual(await el.getAttribute('id'), 'i_am_an_id');
      assert.strictEqual(await el.getAttribute('blar'), null);
      assert.strictEqual(await el.getText(), 'I am a div');

      const size = await el.getSize();
      assert.ok(size.width > 0 && size.height > 0);

      const input = await driver.$('#fbemail');
      assert.ok(((await input.getCSSProperty('background-color')).value as string).includes('rgb'));
      const loc = await input.getLocation();
      assert.ok(loc.x > 0 && loc.y > 0);

      assert.ok(await (await driver.$('=i am a link')).isDisplayed());
      assert.ok(!(await (await driver.$('#invisible div')).isDisplayed()));
      assert.ok(await (await driver.$('=i am a link')).isEnabled());
      await driver.executeScript(`$('#fbemail').attr('disabled', 'disabled');`, []);
      assert.ok(!(await input.isEnabled()));

      const checkbox = await driver.$('#unchecked_checkbox');
      assert.ok(!(await checkbox.isSelected()));
      await checkbox.click();
      await retryInterval(10, 1000, async function () {
        assert.ok(await checkbox.isSelected());
      });

      const rect = await driver.getWindowRect();
      assert.ok(rect.height > 0 && rect.width > 0);
      assert.ok((await driver.getTitle()).includes('I am a page title'));
      assert.ok((await driver.getUrl()).includes('test/guinea-pig'));
      const source = await driver.getPageSource();
      for (const text of ['<html', 'I am a page title', 'i appear 3 times', '</html>']) {
        assert.ok(source.includes(text), `Expected the page source to include '${text}'`);
      }
    });

    it('should type into, clear and report the active element', async function () {
      const comments = await driver.$('#comments');
      await comments.clearValue();
      await comments.setValue('hello world');
      assert.strictEqual(((await comments.getAttribute('value')) as string).toLowerCase(), 'hello world');
      await comments.clearValue();
      assert.strictEqual(await comments.getAttribute('value'), '');

      // the page empties the textbox's default text on focus and restores it on blur,
      // so focus it by clicking instead of clearing it
      const textbox = await driver.$('#i_am_a_textbox');
      await textbox.click();
      await textbox.setValue('hi there');
      const activeEl = await driver.$(await driver.getActiveElement());
      assert.strictEqual(await activeEl.getAttribute('value'), 'hi there');
    });

    it('should navigate to an anchor and keep the window handles', async function () {
      await (await driver.$('=i am an anchor link')).click();
      await retryInterval(10, 500, async function () {
        assert.ok((await driver.getUrl()).includes('#anchor'));
      });
      assert.ok(await driver.getWindowHandles());

      await openPage(driver, await driver.getUrl());
      assert.ok((await driver.getUrl()).includes('#anchor'));
    });
  });

  describe('cookies', function () {
    beforeEach(async function () {
      await openPage(driver, guineaPigPage(baseUrl));
      await driver.deleteCookie(newCookie.name);
    });

    it('should get, set, expire, delete one and delete all cookies', async function () {
      let cookies = await driver.getAllCookies();
      assert.strictEqual(cookies.length, 2);
      doesIncludeCookie(cookies, oldCookie1);
      doesIncludeCookie(cookies, oldCookie2);

      await driver.addCookie(newCookie);
      cookies = await driver.getAllCookies();
      doesIncludeCookie(cookies, newCookie);
      // should not clobber old cookies
      doesIncludeCookie(cookies, oldCookie1);
      doesIncludeCookie(cookies, oldCookie2);

      // a cookie that expired in the past is not set
      const expiredCookie = {
        ...newCookie,
        expiry: parseInt(String(Date.now() / 1000), 10) - 1000,
        name: 'expiredcookie',
      };
      await driver.addCookie(expiredCookie);
      doesNotIncludeCookie(await driver.getAllCookies(), expiredCookie);

      await driver.deleteCookie(newCookie.name);
      cookies = await driver.getAllCookies();
      doesNotIncludeCookie(cookies, newCookie);
      doesIncludeCookie(cookies, oldCookie1);
      doesIncludeCookie(cookies, oldCookie2);

      await driver.addCookie(newCookie);
      await driver.deleteAllCookies();
      assert.strictEqual((await driver.getAllCookies()).length, 0);
    });
  });

  describe('execute', function () {
    beforeEach(async function () {
      await openPage(driver, guineaPigPage(baseUrl));
    });

    it('should execute synchronous JavaScript in the web view', async function () {
      assert.strictEqual(await driver.executeScript('return 1 + 1', []), 2);
      assert.ok(!(await driver.executeScript('1+1', [])));
      assert.ok(await driver.executeScript(GET_RIGHT_INNERHTML, []));
      assert.ok(!(await driver.executeScript(GET_WRONG_INNERHTML, [])));
      await assert.rejects(driver.executeScript(`'nan'--`, []));

      const arg = 'non-element-argument';
      assert.strictEqual(
        await driver.executeScript('var args = Array.prototype.slice.call(arguments, 0); return args[0];', [arg]),
        arg,
      );
      const args = ['one', 'two', 'three'];
      assert.deepStrictEqual(
        await driver.executeScript('var args = Array.prototype.slice.call(arguments, 0); return args;', args),
        args,
      );
    });

    it('should pass elements to and return elements from JavaScript', async function () {
      const el = await driver.findElement('id', 'useragent');
      await driver.executeScript(SCROLL_INTO_VIEW, [el]);
      await assert.rejects(driver.executeScript(SCROLL_INTO_VIEW, [{ELEMENT: (el as any).value + 1}]));

      const result = await driver.executeScript(GET_ELEM_BY_TAGNAME, []);
      assert.ok((result as any[]).length > 0);
    });
  });

  describe('navigation', function () {
    it('should be able to go back and forward', async function (ctx) {
      if (isIosVersionBelow('18.0')) {
        return ctx.skip();
      }
      await openPage(driver, guineaPigPage(baseUrl));
      await (await driver.$('=i am a link')).click();

      await driver.setTimeout({implicit: 0});
      const waitUntilNotExist = async (locator: string, timeout = 5000) => {
        try {
          await waitForCondition(async () => isEmpty(await driver.$$(locator)), {
            waitMs: timeout,
            intervalMs: 300,
          });
        } catch {
          throw new Error(`Element located by '${locator}' still exists after ${timeout}ms timeout`);
        }
      };

      await waitUntilNotExist('#i_am_a_textbox');
      await driver.back();
      await waitUntilNotExist('#only_on_page_2');
      await driver.forward();
      await waitUntilNotExist('#i_am_a_textbox');
      await driver.back();
    });
  });

  describe('frames', function () {
    afterEach(async function () {
      try {
        await driver.switchFrame(null);
      } catch {
        // already at the top level
      }
    });

    it('should switch between frames of a frameset', async function () {
      await openPage(driver, guineaPigFramePage(baseUrl));

      await driver.switchFrame(await driver.$('#frame3'));
      assert.strictEqual(await driver.getTitle(), FRAMESET_TITLE);
      assert.strictEqual(await (await driver.$('<h1 />')).getText(), SUB_FRAME_3_TITLE);

      await driver.switchFrame(null);
      assert.strictEqual(isEmpty(await driver.$$('<frameset />')), false);

      await switchToFrameByIndex(driver, 0);
      const frameSource = await driver.getPageSource();
      assert.ok(frameSource.includes(SUB_FRAME_1_TITLE));
      assert.ok(!frameSource.includes(FRAMESET_TITLE));

      await driver.switchFrame(null);
      await driver.switchFrame(await driver.$('[name="third"]'));
      await driver.switchFrame(await driver.$('[name="childframe"]'));
      assert.strictEqual(isEmpty(await driver.$$('#only_on_page_2')), false);
    });

    it('should switch between iframes', async function () {
      await openPage(driver, guineaPigIframePage(baseUrl));

      await driver.switchFrame(await driver.$('#id-iframe3'));
      assert.strictEqual(await driver.getTitle(), IFRAME_FRAMESET_TITLE);
      assert.strictEqual(await (await driver.$('<h1 />')).getText(), SUB_FRAME_3_TITLE);

      await driver.switchFrame(null);
      assert.strictEqual((await driver.$$('<iframe />')).length, 3);

      await assert.rejects(driver.switchFrame(await driver.$('h1')));

      await driver.switchFrame(await driver.$('[name="iframe1"]'));
      const frameSource = await driver.getPageSource();
      assert.ok(frameSource.includes(SUB_FRAME_1_TITLE));
      assert.ok(!frameSource.includes(IFRAME_FRAMESET_TITLE));
    });

    it('should execute synchronous and asynchronous JavaScript in a frame', async function () {
      await openPage(driver, guineaPigFramePage(baseUrl));
      await driver.setTimeout({script: 2000});

      await switchToFrameByIndex(driver, 1);
      assert.strictEqual(await driver.executeScript(GET_ELEM_SYNC, []), SUB_FRAME_2_TITLE);

      await driver.switchFrame(null);
      await switchToFrameByIndex(driver, 0);
      assert.strictEqual(await driver.executeAsyncScript(GET_ELEM_ASYNC, []), SUB_FRAME_1_TITLE);
    });
  });

  // Last: popups/new tabs are the most likely thing to wedge a session. Native taps are real
  // user gestures, so the new tab opens without safariAllowPopups.
  describe('windows', {skip: isIosVersionBelow('26.0') ? 'new tabs open unreliably below iOS 26' : false}, function () {
    before(async function () {
      await driver.updateSettings({nativeWebTap: true});
    });

    after(async function () {
      await driver.updateSettings({nativeWebTap: false});
    });

    beforeEach(async function () {
      await resetWindows(driver);
      await openPage(driver, guineaPigPage(baseUrl));
    });

    it('should be able to open, switch between and close windows', async function () {
      const initialWindowHandle = await driver.getWindowHandle();

      await (await driver.$('#blanklink')).click();
      await spinTitleEquals(driver, 'I am another page title');

      const newWindowHandle = await driver.getWindowHandle();

      // should still have the first page
      await driver.switchToWindow(initialWindowHandle);
      await spinTitleEquals(driver, 'I am a page title');

      // should still have the second page
      await driver.switchToWindow(newWindowHandle);
      await spinTitleEquals(driver, 'I am another page title');

      // close and we should have the original page
      await driver.closeWindow();
      await spinTitleEquals(driver, 'I am a page title');
    });

    it('should leave the frames of a window behind when switching to another window', async function () {
      const initialWindowHandle = await driver.getWindowHandle();

      await (await driver.$('#blanklink')).click();
      await spinTitleEquals(driver, 'I am another page title');
      const newWindowHandle = await driver.getWindowHandle();

      await driver.switchToWindow(initialWindowHandle);
      await openPage(driver, guineaPigIframePage(baseUrl));
      await driver.switchFrame(await driver.$('#id-iframe3'));
      assert.strictEqual(await (await driver.$('<h1 />')).getText(), SUB_FRAME_3_TITLE);

      // the other window has no such frame, so its own document must be addressed
      await driver.switchToWindow(newWindowHandle);
      await spinTitleEquals(driver, 'I am another page title');
      assert.strictEqual(await (await driver.$('#i_am_an_id')).getText(), 'I am another div');

      // coming back selects the top-level document, not the frame that was left
      await driver.switchToWindow(initialWindowHandle);
      assert.strictEqual((await driver.$$('<iframe />')).length, 3);
    });
  });
});
