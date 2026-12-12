import assert from 'node:assert/strict';
import {describe, it, before, beforeEach, after} from 'node:test';

import {retryInterval} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {TESTAPP_BUNDLE_ID, UICATALOG_BUNDLE_ID} from '../../setup.js';
import {amendCapabilities, getMultipleApps} from '../desired.js';
import {PREDICATE_SEARCH} from '../helpers/element.js';
import {initSession, deleteSession} from '../helpers/session.js';

const SETTINGS_BUNDLE_ID = 'com.apple.Preferences';
const UICAT_CONTAINER = `@${UICATALOG_BUNDLE_ID}`;

// One session serves all the checks below: each of them only needs a simulator preference set at
// session start (or a plain container/app check), and a session start is by far the costliest step
describe('XCUITestDriver - device', function () {
  let driver: Browser;

  before(async function () {
    const caps = amendCapabilities(await getMultipleApps(), {
      'appium:reduceMotion': true,
      'appium:reduceTransparency': true,
      'appium:autoFillPasswords': true,
    });
    driver = await initSession(caps);
  });
  after(async function () {
    await deleteSession();
  });

  it('should install the app and the other apps', async function () {
    assert.strictEqual(await driver.isAppInstalled(UICATALOG_BUNDLE_ID), true);
    assert.strictEqual(await driver.isAppInstalled(TESTAPP_BUNDLE_ID), true);
  });

  it('should be able to push and pull a file in the app container', async function () {
    const stringData = `random string data ${Math.random()}`;
    const remotePath = `${UICAT_CONTAINER}/remote.txt`;

    await driver.pushFile(remotePath, Buffer.from(stringData).toString('base64'));
    const remoteData64 = await driver.pullFile(remotePath);

    assert.strictEqual(Buffer.from(remoteData64, 'base64').toString(), stringData);
  });

  it('should enable password autofill menu in the keyboard', async function () {
    await driver.$('~Text Fields').click();
    const textField = await driver.$('XCUIElementTypeSecureTextField');
    await textField.waitForExist({timeout: 10000});
    await textField.click();
    // The keyboard (and its Passwords key) appears asynchronously after the tap
    await driver.$('~Passwords').waitForExist({timeout: 10000});
  });

  describe('Settings', function () {
    // Settings can restore the last visited page and, right after a Simulator boot, ignore a tap,
    // so tap the 'Accessibility' item (or the back button of that name) until `selector` shows
    async function openAccessibilityItem(selector: string) {
      await retryInterval(3, 0, async function () {
        await driver.$(`${PREDICATE_SEARCH}:name == 'Accessibility'`).click();
        await driver.$(selector).waitForExist({timeout: 5000});
      });
      await driver.$(selector).click();
    }

    async function getSwitchValue(nameSelector: string) {
      return await driver
        .$(`${PREDICATE_SEARCH}:type == 'XCUIElementTypeSwitch' AND name IN {${nameSelector}}`)
        .getAttribute('value');
    }

    // On a freshly booted simulator Settings may start late or not at all, and WDA then keeps
    // reporting the session app as not running, so relaunch it until the list is on the screen
    beforeEach(async function () {
      await retryInterval(3, 0, async function () {
        await driver.terminateApp(SETTINGS_BUNDLE_ID);
        await driver.activateApp(SETTINGS_BUNDLE_ID);
        await driver.waitUntil(async () => (await driver.queryAppState(SETTINGS_BUNDLE_ID)) === 4, {
          timeout: 15000,
          interval: 500,
          timeoutMsg: 'Settings did not come to the foreground',
        });
        await driver.$(`${PREDICATE_SEARCH}:name == 'Accessibility'`).waitForExist({timeout: 20000});
      });
    });

    it('should enable reduce motion', async function () {
      await openAccessibilityItem(
        `${PREDICATE_SEARCH}:type == 'XCUIElementTypeCell' AND name IN {'Reduce Motion', 'Motion', 'MOTION_TITLE'}`,
      );
      assert.strictEqual(await getSwitchValue(`'Reduce Motion', 'REDUCE_MOTION'`), '1');
    });

    it('should enable reduce transparency', async function () {
      await openAccessibilityItem(`${PREDICATE_SEARCH}:name IN {'Display & Text Size', 'DISPLAY_AND_TEXT'}`);
      assert.strictEqual(await getSwitchValue(`'Reduce Transparency', 'REDUCE_TRANSPARENCY'`), '1');
    });
  });
});
