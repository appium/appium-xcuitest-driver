import assert from 'node:assert/strict';
import {describe, it, before, after} from 'node:test';

import {retryInterval} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {SAFARI_CAPS, amendCapabilities, isIosVersionBelow} from '../desired.js';
import {IS_CI, ciSkip} from '../helpers/ci.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';
import {createGuineaPigServerSession, guineaPigPage} from './helpers/index.js';

const CI_WEBVIEW_ATOM_WAIT_TIMEOUT_MS = 45000;

describe(
  'safari - alerts',
  {skip: isIosVersionBelow('18.0') ? ciSkip('JS dialog handling hangs on iOS < 18 on CI') : false},
  function () {
    let driver: Browser;
    const guineaPigServer = createGuineaPigServerSession();

    before(async function () {
      const {baseUrl} = await guineaPigServer.setup();
      const caps = amendCapabilities(SAFARI_CAPS, {
        'appium:safariInitialUrl': guineaPigPage(baseUrl),
        'appium:safariAllowPopups': true,
        ...(IS_CI ? {'appium:webviewAtomWaitTimeout': CI_WEBVIEW_ATOM_WAIT_TIMEOUT_MS} : {}),
      });

      driver = await initSession(caps);
      await driver.setTimeout({implicit: 0});
    }, SESSION_TEST_OPTIONS);
    after(async function () {
      await deleteSession();
      await guineaPigServer.teardown();
    });

    async function findWithRetry(selector: string) {
      let element: any;
      await retryInterval(IS_CI ? 8 : 5, 1000, async function () {
        const els = (await driver.$$(selector)) as unknown as any[];
        if (els.length === 0) {
          throw new Error(`Element '${selector}' not found`);
        }
        element = els[0];
      });
      return element;
    }

    it('should get the text of an alert and accept it', async function () {
      await (await findWithRetry('#alert1')).click();
      assert.ok((await driver.getAlertText()).includes('I am an alert'));
      await retryInterval(5, 500, driver.acceptAlert.bind(driver));
      assert.ok((await driver.getTitle()).includes('I am a page title'));
    });

    it('should set text of prompt', async function () {
      await (await findWithRetry('#prompt1')).click();
      await driver.sendAlertText('of course!');
      await retryInterval(5, 500, driver.acceptAlert.bind(driver));

      const el = await findWithRetry('#promptVal');
      assert.strictEqual(await el.getAttribute('value'), 'of course!');
    });
  },
);
