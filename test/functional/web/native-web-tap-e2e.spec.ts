import assert from 'node:assert/strict';
import {describe, it, before, after} from 'node:test';

import {retryInterval} from 'asyncbox';
import type {Browser} from 'webdriverio';

import {amendCapabilities, getUICatalogCaps, isIosVersionAtLeast, SAFARI_CAPS, DEVICE_NAME} from '../desired.js';
import {ciSkip} from '../helpers/ci.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';
import {
  createGuineaPigServerSession,
  guineaPigAppBannerPage,
  guineaPigCrossOriginIframeWrapPage,
  guineaPigDragAndDropPage,
  guineaPigNestedIframeWrapPage,
  guineaPigPage,
  guineaPigScrollablePage,
  openPage,
  spinTitle,
  spinTitleEquals,
} from './helpers/index.js';

const SPIN_RETRIES = 25;
const PAGE_3_LINK = 'i am a link to page 3';
const PAGE_3_TITLE = 'Another Page: page 3';
const SCROLL_AMT = 1400;
// within the page: iOS 26 clamps a scroll past the end ~300 ms later, so the target moves
const SCROLL_SCRIPT =
  `window.scrollBy(0, Math.min(${SCROLL_AMT}, ` +
  'document.documentElement.scrollHeight - window.innerHeight - window.scrollY))';

let baseUrl: string;

async function loadPage(driver: Browser, url: string) {
  await retryInterval(5, 1000, async function () {
    await openPage(driver, url);
    assert.ok(!(await spinTitle(driver)).includes('Cannot Open Page'));
    // pages share a title; a navigation from the previous tap can still win
    const current = new URL(await driver.getUrl()).pathname;
    assert.strictEqual(current, new URL(url).pathname, `Expected to load '${url}', but the page is '${current}'`);
  });
}

// Sets up a Safari session against the guinea pig pages, with whatever
// native-tap capabilities the caller wants exercised.
async function initSafariDriver(extraCaps: Record<string, unknown>): Promise<Browser> {
  const driver = await initSession(
    amendCapabilities(SAFARI_CAPS, {
      'appium:deviceName': DEVICE_NAME,
      'appium:safariInitialUrl': guineaPigPage(baseUrl),
      ...extraCaps,
    }),
  );
  return driver;
}

// Sets up a UIKitCatalog session, navigates to its "Web View" screen, and
// switches into that embedded WKWebView's context - a webview with no
// Safari chrome (address bar, tab bar, smart app banner) to throw off the
// calibrated transform - with whatever native-tap capabilities the caller
// wants exercised.
async function initHybridWebviewDriver(extraCaps: Record<string, unknown>): Promise<Browser> {
  const uiCatalogCaps = await getUICatalogCaps();
  const driver = await initSession(amendCapabilities(uiCatalogCaps, extraCaps));

  // The "Web View" cell is below the fold on the UIKitCatalog samples list, but
  // XCTest scrolls it into view on tap, so no explicit scroll/swipe is needed.
  await driver.$('~Web View').click();

  const contexts = (await driver.execute('mobile: getContexts', {waitForWebviewMs: 5000})) as unknown as {
    id: string;
  }[];
  const webviewContext = contexts.find((ctx) => ctx.id.startsWith('WEBVIEW_'));
  assert.ok(webviewContext, `Expected to find a WEBVIEW_ context, but got: ${JSON.stringify(contexts)}`);
  await driver.switchContext(webviewContext!.id);

  return driver;
}

describe('native web tap -', function () {
  const guineaPigServer = createGuineaPigServerSession();

  before(async function () {
    baseUrl = (await guineaPigServer.setup()).baseUrl;
  });

  after(async function () {
    await guineaPigServer.teardown();
  });

  // One Safari session for everything: the native tap settings are plain runtime toggles.
  describe('Safari -', function () {
    let driver: Browser;

    before(async function () {
      driver = await initSafariDriver({'appium:nativeWebTap': true});
    }, SESSION_TEST_OPTIONS);

    after(async function () {
      await deleteSession();
    });

    describe('nativeWebTap -', function () {
      it('should be able to tap on an element', async function () {
        await loadPage(driver, guineaPigPage(baseUrl));

        await driver.$(`=${PAGE_3_LINK}`).click();

        await spinTitleEquals(driver, PAGE_3_TITLE, SPIN_RETRIES);
      });
    });

    // W3C actions in a plain webview go to native WDA, which has no notion of web elements.
    describe('w3c actions -', function () {
      it('should perform a drag and drop via the W3C actions API while handled by native WDA', async function () {
        await loadPage(driver, guineaPigDragAndDropPage(baseUrl));

        const columnA = await driver.$('#column-a');
        const columnB = await driver.$('#column-b');
        await columnA.waitForExist({timeout: 5000});
        await columnB.waitForExist({timeout: 5000});

        assert.strictEqual((await columnA.getText()).trim(), 'A');
        assert.strictEqual((await columnB.getText()).trim(), 'B');

        // column-a/column-b must be resolved to native coordinates. Moving the pointer over the
        // drop target repeatedly (not teleporting in one jump) mirrors a real drag gesture.
        let action = driver
          .action('pointer', {parameters: {pointerType: 'touch'}})
          .move({duration: 0, origin: columnA})
          .down({button: 0})
          .pause(100);
        for (let i = 0; i < 10; i++) {
          action = action.move({duration: 60, origin: columnB}).pause(40);
        }
        await action.pause(300).up({button: 0}).perform();

        await driver.waitUntil(async () => (await columnA.getText()).trim() === 'B', {
          timeout: 5000,
          timeoutMsg: 'columns did not swap content after performing the drag and drop actions',
        });

        assert.strictEqual((await columnA.getText()).trim(), 'B');
        assert.strictEqual((await columnB.getText()).trim(), 'A');

        // pointerup must have fired too, resetting the styling set on pointerdown/pointermove
        const aStyle = ((await columnA.getAttribute('style')) ?? '').replace(/\s/g, '');
        assert.ok(aStyle.includes('opacity:1'), `Expected column-a opacity to be reset, got style="${aStyle}"`);

        const aClass = (await columnA.getAttribute('class')) ?? '';
        const bClass = (await columnB.getAttribute('class')) ?? '';
        assert.ok(!aClass.includes('over'), `Expected column-a to not have the "over" class, got "${aClass}"`);
        assert.ok(!bClass.includes('over'), `Expected column-b to not have the "over" class, got "${bClass}"`);
      });
    });

    // Strict mode always takes the coordinate-calibration path (which also needs to
    // account for a sub-frame's offset); plain nativeWebTap taps the native element.
    describe('nativeWebTapStrict -', function () {
      before(async function () {
        await driver.updateSettings({nativeWebTapStrict: true});
      });

      after(async function () {
        await driver.updateSettings({nativeWebTapStrict: false});
      });

      it('should be able to tap on an element', async function () {
        await loadPage(driver, guineaPigPage(baseUrl));

        await driver.$(`=${PAGE_3_LINK}`).click();

        await spinTitleEquals(driver, PAGE_3_TITLE, SPIN_RETRIES);
      });

      it('should be able to tap on an element when the app banner is up', async function () {
        await loadPage(driver, guineaPigAppBannerPage(baseUrl));

        await driver.$(`=${PAGE_3_LINK}`).click();

        await spinTitleEquals(driver, PAGE_3_TITLE, SPIN_RETRIES);
      });

      it('should be able to tap on an element after scrolling', async function () {
        await loadPage(driver, guineaPigScrollablePage(baseUrl));
        // mobile: scroll selects text instead of scrolling in Safari, so scroll via JS instead.
        await driver.execute(SCROLL_SCRIPT);

        await driver.$(`=${PAGE_3_LINK}`).click();

        await spinTitleEquals(driver, PAGE_3_TITLE, SPIN_RETRIES);
      });

      it(
        'should be able to tap on an element after changing orientation',
        {skip: ciSkip('landscape rotation is unreliable on CI simulators')},
        async function () {
          await loadPage(driver, guineaPigPage(baseUrl));

          try {
            await driver.setOrientation('LANDSCAPE');

            await driver.$(`=${PAGE_3_LINK}`).click();

            await spinTitleEquals(driver, PAGE_3_TITLE, SPIN_RETRIES);
          } finally {
            await driver.setOrientation('PORTRAIT');
          }
        },
      );

      // The outer frame's offset is summed into the tap position, so nesting covers the single-frame case too.
      it('should be able to tap on an element inside a nested same-origin iframe', async function () {
        await loadPage(driver, guineaPigNestedIframeWrapPage(baseUrl));
        await driver.switchFrame(await driver.$('#id-outer-wrap'));
        await driver.switchFrame(await driver.$('#id-wrapped'));

        await driver.$(`=${PAGE_3_LINK}`).click();

        // The click navigates the iframe itself, which can detach it and reset
        // curWebFrames - read the new title from the top level instead.
        await driver.switchFrame(null);
        await retryInterval(SPIN_RETRIES, 500, async function () {
          const title = await driver.execute(
            "return document.getElementById('id-outer-wrap').contentDocument.getElementById('id-wrapped').contentDocument.title;",
          );
          assert.strictEqual(title, PAGE_3_TITLE);
        });
      });

      // Pins the real WebKit error text that the friendly cross-origin message is matched against.
      it('should fail with a clear error when switching into a cross-origin iframe', async function () {
        const crossOriginServer = createGuineaPigServerSession();
        try {
          const crossOriginBaseUrl = (await crossOriginServer.setup()).baseUrl;
          await loadPage(driver, guineaPigCrossOriginIframeWrapPage(baseUrl, crossOriginBaseUrl));

          await assert.rejects(driver.switchFrame(await driver.$('#id-cross-origin')), /different origin/);
        } finally {
          await crossOriginServer.teardown();
        }
      });

      it('should keep the focus and the keyboard open while calibrating', async function () {
        await loadPage(driver, guineaPigPage(baseUrl));

        const comments = await driver.$('[name="comments"]');
        await driver.elementSendKeys(comments.elementId as any, 'a');
        await retryInterval(5, 500, async function () {
          assert.ok(await driver.execute('mobile: isKeyboardShown'));
        });

        await driver.execute('mobile: calibrateWebToRealCoordinatesTranslation');

        assert.strictEqual(
          await driver.execute('return document.activeElement && document.activeElement.name'),
          'comments',
        );
        assert.ok(await driver.execute('mobile: isKeyboardShown'));
      });
    });
  });

  // A webview with no Safari chrome (address bar, tab bar, smart app banner).
  // TODO: UIKitCatalog's web view exposes no inspectable page ('Empty page dictionary') on iOS 27.2
  describe(
    'Hybrid webview - nativeWebTapStrict -',
    {skip: isIosVersionAtLeast('27.2') ? 'web view is not inspectable on iOS 27.2' : false},
    function () {
      let driver: Browser;

      before(async function () {
        driver = await initHybridWebviewDriver({'appium:nativeWebTapStrict': true});
      }, SESSION_TEST_OPTIONS);

      after(async function () {
        await deleteSession();
      });

      it('should be able to tap on an element', async function () {
        await loadPage(driver, guineaPigPage(baseUrl));

        await driver.$(`=${PAGE_3_LINK}`).click();

        await spinTitleEquals(driver, PAGE_3_TITLE, SPIN_RETRIES);
      });

      it('should be able to tap on an element after changing orientation', async function () {
        await loadPage(driver, guineaPigPage(baseUrl));

        try {
          await driver.setOrientation('LANDSCAPE');

          await driver.$(`=${PAGE_3_LINK}`).click();

          await spinTitleEquals(driver, PAGE_3_TITLE, SPIN_RETRIES);
        } finally {
          await driver.setOrientation('PORTRAIT');
        }
      });
    },
  );
});
