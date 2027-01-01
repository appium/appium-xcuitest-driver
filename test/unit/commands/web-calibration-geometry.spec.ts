import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {runInNewContext} from 'node:vm';

import {errors} from 'appium/driver.js';
import {util} from 'appium/support.js';
import sinon from 'sinon';

import {findSafariWindow} from '../../../lib/commands/helpers/safari-window.js';
import {applyCalibration, viewportSignature} from '../../../lib/commands/web-native-bridge.js';
import {XCUITestDriver} from '../../../lib/driver.js';
import {
  injectCalibrationOverlay,
  readCalibrationTaps,
  removeCalibrationOverlay,
} from '../../../lib/page-scripts/calibration.js';
import {toProgram} from '../../../lib/page-scripts/serialize.js';

describe('web calibration native geometry', () => {
  it('adds frame offsets in CSS pixels before applying independent axis scales', () => {
    const data = {offsetX: 1, offsetY: 20, pixelRatioX: 0.5, pixelRatioY: 1.5};
    const frame = {crossOrigin: false, offsetX: 10, offsetY: 5} as const;
    assert.deepStrictEqual(applyCalibration(data, frame, {x: 3, y: 2}), {x: 7.5, y: 30.5});
    assert.throws(() => applyCalibration(data, {crossOrigin: true}, {x: 0, y: 0}), /cross-origin/);
  });

  for (const change of ['position', 'size', 'display', 'reset', 'measured', 'unchanged', 'null timeout']) {
    it(`should handle ${change} with an unchanged CSS viewport`, async () => {
      const driver = new XCUITestDriver({} as any);
      driver.curContext = 'WEBVIEW_same';
      const rect = {x: 20, y: 50, width: 400, height: 600};
      const state = {
        innerWidth: 400,
        innerHeight: 600,
        outerWidth: 400,
        outerHeight: 600,
        isScrolledToTop: true,
        visualViewportWidth: 400,
        visualViewportHeight: 600,
        visualViewportOffsetLeft: 0,
        visualViewportOffsetTop: 0,
        visualViewportScale: 1,
      };
      let taps: {x: number; y: number}[] = [];
      const sandbox = sinon.createSandbox();
      try {
        sandbox.stub(driver, 'waitForAtom').callsFake(async (p: any) => await p);
        sandbox
          .stub(driver, 'findNativeElementOrElements')
          .resolves({'element-6066-11e4-a52e-4f735466cecf': 'webview'});
        const proxy = sandbox
          .stub(driver, 'proxyCommand')
          .callsFake(async (path: string) => (path.endsWith('/rect') ? {...rect} : {}));
        const tap = sandbox.stub(driver, 'mobileTap').callsFake(async (x: number, y: number) => {
          taps.push({x: x - rect.x, y: y - rect.y});
        });
        driver._remote = {
          execute: async (script: string) => {
            if (script === toProgram(injectCalibrationOverlay)) {
              taps = [];
              return;
            }
            if (script === toProgram(readCalibrationTaps)) {
              return taps;
            }
            return state;
          },
        } as any;
        if (change === 'reset') {
          await driver.updateSettings({currentDisplayId: 3});
        }
        const implicitWaitMs = change === 'null timeout' ? null : 1234;
        driver.implicitWaitMs = implicitWaitMs;
        assert.deepEqual(await driver.translateWebCoords(10, 10), {x: 30, y: 60});
        assert.equal(tap.callCount, 2);
        const rectReads = () => proxy.getCalls().filter(({args}) => args[0].endsWith('/webview/rect')).length;
        assert.equal(rectReads(), 2, 'cold lookup only reads the anchor and fitted geometry');
        if (change === 'measured') {
          let count = 0;
          const points = await driver.translateMeasuredWebPoints(async () => {
            if (++count === 1) {
              rect.y += 50;
              return [{x: 1, y: 1}];
            }
            return [{x: 10, y: 10}];
          });
          assert.equal(count, 2);
          assert.deepEqual(points, [{x: 30, y: 110}]);
          assert.equal(tap.callCount, 4);
          assert.equal(rectReads(), 6, 'one validation, fresh anchor and fit, final validation');
          return;
        }
        if (change === 'position') {
          rect.x = 80;
        }
        if (change === 'size') {
          rect.width = 500;
        }
        if (change === 'display') {
          await driver.updateSettings({currentDisplayId: 3});
        }
        if (change === 'reset') {
          await driver.updateSettings({currentDisplayId: null});
        }
        assert.deepEqual(await driver.translateWebCoords(10, 10), {x: rect.x + 10, y: rect.y + 10});
        assert.equal(tap.callCount, ['unchanged', 'null timeout'].includes(change) ? 2 : 4);
        assert.equal(driver.implicitWaitMs, implicitWaitMs);
      } finally {
        sandbox.restore();
      }
    });
  }
});

describe('Safari WebView reference reuse', () => {
  function setup() {
    const driver = new XCUITestDriver({} as any);
    driver.safari = true;
    driver.curContext = '123.1';
    const rect = {x: 0, y: 20, width: 400, height: 600};
    let offset = {x: 0, y: 0};
    const viewport = {innerWidth: 400, innerHeight: 600, visualViewportScale: 1, visibilityState: 'visible'};
    let taps: {x: number; y: number}[] = [];
    const tap = sinon.stub(driver, 'mobileTap').callsFake(async (x: number, y: number) => {
      taps.push({x: x - rect.x - offset.x, y: y - rect.y - offset.y});
    });
    sinon.stub(driver, 'waitForAtom').callsFake(async (p: any) => await p);
    driver._remote = {
      execute: async (script: string) => {
        if (script === toProgram(injectCalibrationOverlay)) {
          taps = [];
        } else if (script === toProgram(readCalibrationTaps)) {
          return taps;
        }
        return viewport;
      },
    } as any;
    const find = sinon.stub(driver, 'findNativeElementOrElements');
    const all = find.withArgs('class name', 'XCUIElementTypeWebView', true).resolves([util.wrapElement('view')]);
    const first = find.withArgs('class name', 'XCUIElementTypeWebView', false).resolves(util.wrapElement('view'));
    find.withArgs('class name', 'XCUIElementTypeKeyboard', true).resolves([]);
    const proxy = sinon.stub(driver, 'proxyCommand').callsFake(async () => ({...rect}));
    const translate = () => driver.translateWebCoords(10, 10);
    return {
      driver,
      rect,
      tap,
      all,
      first,
      proxy,
      translate,
      viewport,
      setWindowOffset: (value: typeof offset) => {
        offset = value;
      },
    };
  }

  function deviceSetup(device = 'iphone') {
    const fixture = setup();
    const {driver, rect, proxy} = fixture;
    sinon.stub(driver, 'isRealDevice').returns(true);
    driver.cachedWdaStatus = {device, os: {version: '27.3.1'}};
    const root = proxy.withArgs('/wda/element/view/attributes', 'POST').callsFake(async () => ({rect: {...rect}}));
    return {...fixture, root};
  }

  it('checks the current Safari root once per warm batch', async () => {
    const {driver, proxy, translate, rect, tap} = deviceSetup();
    await translate();
    proxy.resetHistory();
    await driver.translateMeasuredWebPoints(async () => [
      {x: 5, y: 10},
      {x: 9, y: 20},
    ]);
    sinon.assert.calledOnceWithExactly(proxy, '/wda/element/view/attributes', 'POST', {attributes: ['rect']});
    rect.x = 6;
    assert.deepEqual(await translate(), {x: 16, y: 30});
    assert.equal(tap.callCount, 4);
  });

  it('probes an old WDA once and continues validating with individual rect requests', async () => {
    const {root, translate, proxy, rect} = deviceSetup();
    root.rejects(new errors.UnknownCommandError());
    await translate();
    await translate();
    rect.y = 50;
    assert.deepEqual(await translate(), {x: 10, y: 60});
    sinon.assert.calledOnce(root);
    assert.equal(proxy.getCalls().filter(({args}) => args[0].endsWith('/rect')).length, 6);
  });

  it('validates a malformed response with GET and propagates transport failures', async () => {
    const {root, translate, proxy, tap} = deviceSetup();
    await translate();
    proxy.resetHistory();
    root.onFirstCall().resolves({rect: {x: 0}});
    assert.deepEqual(await translate(), {x: 10, y: 30});
    assert.equal(proxy.secondCall.args[0], '/element/view/rect');
    root.rejects(new Error('offline'));
    await assert.rejects(translate(), /offline/);
    sinon.assert.calledTwice(tap);
  });

  function windowSetup() {
    const fixture = deviceSetup('ipad');
    const {driver, rect, proxy} = fixture;
    rect.y = 0;
    const windowRect = {x: 100, y: 120, width: 400, height: 600};
    const scene = {name: 'card:com.apple.mobilesafari:sceneID:a', nativeAccessibilityElement: false as boolean | null};
    const card = proxy
      .withArgs('/wda/element/card/attributes', 'POST')
      .callsFake(async () => ({...scene, rect: {...windowRect}}));
    const multi = proxy.withArgs('/wda/elements/attributes', 'POST').callsFake(async () => ({
      card: {...scene, rect: {...windowRect}},
      view: {rect: {...rect}},
    }));
    proxy.withArgs('/appium/settings', 'GET').resolves({defaultActiveApplication: 'com.apple.mobilesafari'});
    const search = proxy.withArgs('/elements', 'POST').resolves([util.wrapElement('card')]);
    const original = driver.remote.execute.bind(driver.remote);
    driver._remote = {
      execute: async (script: string) =>
        script.includes('window.screen.width') ? {width: 744, height: 1133} : await original(script),
    } as any;
    fixture.setWindowOffset(windowRect);
    return {...fixture, windowRect, scene, card, search, multi};
  }

  function returningWindow() {
    const fixture = windowSetup();
    const {driver} = fixture;
    driver.contexts = ['123.1', '123.2'];
    Object.assign(driver.remote, {isConnected: true, selectPage: async () => {}, disconnect: async () => {}});
    const back = async () => driver.setContext('WEBVIEW_123.1');
    const roundTrip = async () => {
      await driver.setContext('NATIVE_APP');
      await back();
    };
    return {...fixture, back, roundTrip};
  }

  for (const via of ['native', 'other page', 'new page']) {
    it(`validates the original Safari window in one call after returning from ${via}`, async () => {
      const {driver, translate, tap, back, proxy, multi, search} = returningWindow();
      await translate();
      if (via === 'new page') {
        await driver.onPageChange({
          appIdKey: '123',
          pageArray: [
            {id: 1, url: 'https://example.test/', isKey: true},
            {id: 3, url: 'https://example.test/b', isKey: false},
          ],
        });
        assert.equal(driver.curContext, '123.3');
      } else {
        await driver.setContext(via === 'native' ? 'NATIVE_APP' : 'WEBVIEW_123.2');
      }
      await back();
      proxy.resetHistory();
      assert.deepEqual(await translate(), {x: 110, y: 130});
      sinon.assert.calledOnce(multi);
      sinon.assert.calledOnce(proxy);
      sinon.assert.notCalled(search);
      sinon.assert.calledTwice(tap);
    });
  }

  it('measures the element again on return and validates once after the batch', async () => {
    const {driver, roundTrip, tap, multi} = returningWindow();
    const measure = sinon
      .stub()
      .onFirstCall()
      .resolves([{x: 1, y: 2}])
      .onSecondCall()
      .resolves([{x: 15, y: 25}]);
    await driver.translateMeasuredWebPoints(measure);
    await roundTrip();
    multi.resetHistory();
    assert.deepEqual(await driver.translateMeasuredWebPoints(measure), [{x: 115, y: 145}]);
    sinon.assert.calledTwice(measure);
    sinon.assert.calledOnce(multi);
    sinon.assert.calledTwice(tap);
  });

  it('blocks the hidden tab before WDA lookup or a calibration tap, then validates a visible return', async () => {
    const {driver, translate, roundTrip, viewport, proxy, tap} = returningWindow();
    await translate();
    await roundTrip();
    viewport.visibilityState = 'hidden';
    proxy.resetHistory();
    await assert.rejects(translate(), /not visible/);
    await assert.rejects(
      driver.translateMeasuredWebPoints(async () => [{x: 1, y: 1}]),
      /not visible/,
    );
    sinon.assert.notCalled(proxy);
    viewport.visibilityState = 'visible';
    await translate();
    sinon.assert.calledOnce(proxy);
    sinon.assert.calledTwice(tap);
  });

  it('does not commit a measurement across an intervening context round trip', async () => {
    const {driver, translate, roundTrip, tap} = returningWindow();
    await translate();
    await assert.rejects(
      driver.translateMeasuredWebPoints(async () => {
        await roundTrip();
        return [{x: 1, y: 2}];
      }),
      /context changed/,
    );
    sinon.assert.calledTwice(tap);
  });

  it('rejects a context switch while the native validation is pending', async () => {
    const {translate, roundTrip, multi, rect, scene, windowRect, tap} = returningWindow();
    await translate();
    multi.callsFake(async () => {
      await roundTrip();
      return {view: {rect}, card: {...scene, rect: windowRect}};
    });
    await assert.rejects(translate(), /context changed/);
    sinon.assert.calledTwice(tap);
  });

  it('recalibrates for a changed window position or viewport scale on return', async () => {
    const {translate, roundTrip, windowRect, viewport, tap} = returningWindow();
    await translate();
    await roundTrip();
    windowRect.x += 50;
    assert.deepEqual(await translate(), {x: 160, y: 130});
    await roundTrip();
    viewport.visualViewportScale = 0.5;
    await translate();
    assert.equal(tap.callCount, 6);
  });

  it('never borrows the transform from another page with equal dimensions', async () => {
    const {driver, translate, tap, back} = returningWindow();
    await translate();
    await driver.setContext('WEBVIEW_123.2');
    await translate();
    await back();
    await translate();
    assert.equal(tap.callCount, 6);
  });

  it('drops a closed tab even when native is current', async () => {
    const {driver, translate} = returningWindow();
    await translate();
    await driver.setContext('NATIVE_APP');
    await driver.onPageChange({
      appIdKey: '123',
      pageArray: [{id: 2, url: 'https://example.test/b', isKey: true}],
    });
    assert.equal(driver._webviewCalibrationCache, null);
  });

  it('does not retain a window across a debugger disconnect', async () => {
    const {driver, translate} = returningWindow();
    await translate();
    await driver.stopRemote();
    assert.equal(driver._webviewCalibrationCache, null);
  });

  it('still invalidates a suspended window after an app command or WDA settings change', async () => {
    const {driver, translate, back, tap} = returningWindow();
    await translate();
    await driver.setContext('NATIVE_APP');
    await driver.mobileActivateApp('com.apple.mobilesafari');
    await back();
    await translate();
    assert.equal(tap.callCount, 4);
    await driver.setContext('NATIVE_APP');
    await driver.updateSettings({currentDisplayId: 2});
    await driver.updateSettings({currentDisplayId: null});
    await back();
    await translate();
    assert.equal(tap.callCount, 6);
  });

  it('revalidates both IDs on return with a single-element WDA', async () => {
    const {translate, roundTrip, root, card, multi, tap} = returningWindow();
    multi.rejects(new errors.UnknownCommandError());
    await translate();
    await roundTrip();
    root.resetHistory();
    card.resetHistory();
    await translate();
    sinon.assert.calledOnce(multi);
    sinon.assert.calledOnce(root);
    sinon.assert.calledOnce(card);
    sinon.assert.calledTwice(tap);
  });

  it('checks foreground state on return and rejects a rear window without tapping', async () => {
    const {translate, roundTrip, scene, tap} = returningWindow();
    await translate();
    await roundTrip();
    scene.nativeAccessibilityElement = true;
    await assert.rejects(translate(), /foreground/);
    sinon.assert.calledTwice(tap);
  });

  it('uses the iPad window center and detects movement at unchanged WebView size', async () => {
    const {translate, tap, windowRect, proxy, search} = windowSetup();
    assert.deepEqual(await translate(), {x: 110, y: 130});
    assert.deepEqual(tap.firstCall.args, [293, 413]);
    sinon.assert.calledWith(proxy, '/appium/settings', 'POST', {
      settings: {defaultActiveApplication: 'com.apple.mobilesafari'},
    });
    proxy.resetHistory();
    await translate();
    sinon.assert.notCalled(search);
    sinon.assert.calledOnceWithExactly(proxy, '/wda/elements/attributes', 'POST', {
      elements: [
        {id: 'view', attributes: ['rect']},
        {id: 'card', attributes: ['rect', 'name', 'nativeAccessibilityElement']},
      ],
    });
    windowRect.x += 50;
    assert.deepEqual(await translate(), {x: 160, y: 130});
    assert.equal(tap.callCount, 4);
  });

  it('checks both IDs after fitting and after measuring an entire list of points', async () => {
    const {driver, root, card, multi} = windowSetup();
    const measure = async () => [
      {x: 1, y: 2},
      {x: 3, y: 4},
    ];
    await driver.translateMeasuredWebPoints(measure);
    sinon.assert.calledOnce(root);
    sinon.assert.calledOnce(card);
    sinon.assert.calledTwice(multi);
    sinon.assert.callOrder(root, card, multi);
    await driver.translateMeasuredWebPoints(measure);
    sinon.assert.calledThrice(multi);
    sinon.assert.calledOnce(root);
    sinon.assert.calledOnce(card);
  });

  it('refits if only the WebView rect in a combined response changes', async () => {
    const {translate, rect, scene, windowRect, multi, tap} = windowSetup();
    await translate();
    multi.resetHistory();
    multi.onFirstCall().resolves({
      view: {rect: {...rect, width: rect.width - 10}},
      card: {...scene, rect: windowRect},
    });
    assert.deepEqual(await translate(), {x: 110, y: 130});
    assert.equal(tap.callCount, 4);
  });

  it('probes a single-element WDA once and continues checking both elements', async () => {
    const {translate, multi, root, card, windowRect} = windowSetup();
    multi.rejects(new errors.UnknownCommandError());
    await translate();
    root.resetHistory();
    card.resetHistory();
    await translate();
    sinon.assert.calledOnce(root);
    sinon.assert.calledOnce(card);
    windowRect.y += 30;
    assert.deepEqual(await translate(), {x: 110, y: 160});
    sinon.assert.calledOnce(multi);
  });

  it('rejects missing or invalid geometry and transport errors without using single reads', async () => {
    for (const response of [{}, {view: {rect: {x: 0, y: 0, width: 400, height: 600}}}, new Error('offline')]) {
      const {translate, multi, root, card, tap, driver} = windowSetup();
      await translate();
      root.resetHistory();
      card.resetHistory();
      if (response instanceof Error) {
        multi.rejects(response);
      } else {
        multi.resolves(response);
      }
      await assert.rejects(translate(), /Cannot confirm|offline/);
      sinon.assert.notCalled(root);
      sinon.assert.notCalled(card);
      sinon.assert.calledTwice(tap);
      assert.equal(driver._webviewCalibrationCache, null);
    }
  });

  it('refits when the scene changes without moving or resizing the window', async () => {
    const {translate, scene, tap} = windowSetup();
    await translate();
    scene.name += '2';
    await translate();
    assert.equal(tap.callCount, 4);
  });

  for (const flag of [true, null]) {
    it(`does not dispatch a tap when the cached Safari card has AX flag ${flag}`, async () => {
      const {translate, tap, scene, driver} = windowSetup();
      await translate();
      scene.nativeAccessibilityElement = flag;
      await assert.rejects(translate(), /foreground/);
      sinon.assert.calledTwice(tap);
      assert.equal(driver._webviewCalibrationCache, null);
    });
  }

  it('rebinds an expired SpringBoard card before using it again', async () => {
    const {translate, multi, search} = windowSetup();
    await translate();
    multi.resetHistory();
    multi.onFirstCall().rejects(new errors.StaleElementReferenceError());
    await translate();
    sinon.assert.calledTwice(search);
  });

  it('skips SpringBoard on full-screen iPad and restores the active application on ambiguous matches', async () => {
    const {driver, rect, proxy, search, tap} = windowSetup();
    driver._supportsElementAttributes = true;
    assert.equal(await findSafariWindow(driver, rect, async () => rect), undefined);
    sinon.assert.notCalled(proxy);
    search.resolves([util.wrapElement('card'), util.wrapElement('second')]);
    await assert.rejects(
      findSafariWindow(driver, rect, async () => ({width: 744, height: 1133})),
      /2 matching/,
    );
    assert.deepEqual(proxy.lastCall.args, [
      '/appium/settings',
      'POST',
      {settings: {defaultActiveApplication: 'com.apple.mobilesafari'}},
    ]);
    sinon.assert.notCalled(tap);
  });

  it('rechecks a stale batched root through the existing Safari lookup', async () => {
    const {translate, root, all, tap} = deviceSetup();
    await translate();
    root.resetHistory();
    root.onFirstCall().rejects(new errors.StaleElementReferenceError());
    await translate();
    sinon.assert.calledTwice(all);
    sinon.assert.calledTwice(tap);
  });

  it('checks fresh geometry by ID and refits when only the native position changes', async () => {
    const {rect, tap, all, proxy, translate} = setup();
    assert.deepEqual(await translate(), {x: 10, y: 30});
    all.resetHistory();
    proxy.resetHistory();
    assert.deepEqual(await translate(), {x: 10, y: 30});
    sinon.assert.notCalled(all);
    sinon.assert.calledOnceWithExactly(proxy, '/element/view/rect', 'GET');
    rect.x = 40;
    assert.deepEqual(await translate(), {x: 50, y: 30});
    sinon.assert.calledOnce(all);
    assert.equal(tap.callCount, 4);
  });

  it('reuses only the outermost node of nested Safari WebViews', async () => {
    const {driver, all, proxy, translate} = setup();
    const root = util.wrapElement('view');
    const child = util.wrapElement('child');
    const leaf = util.wrapElement('leaf');
    all.onFirstCall().resolves([root, child, leaf]);
    all.onSecondCall().resolves([child, leaf]);
    await translate();
    assert.deepEqual(all.secondCall.args[3], root);
    assert.equal(driver._webviewCalibrationCache?.webviewId, 'view');
    proxy.resetHistory();
    await translate();
    sinon.assert.calledTwice(all);
    sinon.assert.calledOnceWithExactly(proxy, '/element/view/rect', 'GET');
  });

  for (const ErrorClass of [errors.StaleElementReferenceError, errors.NoSuchElementError]) {
    it(`recovers from ${ErrorClass.name} and refits a replacement even at the same position`, async () => {
      const {driver, tap, all, first, proxy, translate} = setup();
      await translate();
      proxy.withArgs('/element/view/rect').rejects(new ErrorClass());
      all.resolves([util.wrapElement('replacement')]);
      first.resolves(util.wrapElement('replacement'));
      assert.deepEqual(await translate(), {x: 10, y: 30});
      assert.equal(tap.callCount, 4);
      assert.equal(driver._webviewCalibrationCache?.webviewId, 'replacement');
    });
  }

  it('rebinds the same ID after WDA eviction without an extra calibration', async () => {
    const {all, tap, proxy, translate} = setup();
    await translate();
    all.resetHistory();
    proxy.resetHistory();
    proxy.withArgs('/element/view/rect').onFirstCall().rejects(new errors.StaleElementReferenceError());
    assert.deepEqual(await translate(), {x: 10, y: 30});
    assert.deepEqual(await translate(), {x: 10, y: 30});
    sinon.assert.calledOnce(all);
    sinon.assert.calledTwice(tap);
  });

  it('propagates transport errors without reusing old coordinates or tapping', async () => {
    const {all, tap, proxy, translate} = setup();
    await translate();
    all.resetHistory();
    proxy.rejects(new Error('transport error'));
    await assert.rejects(translate(), /transport error/);
    sinon.assert.notCalled(all);
    sinon.assert.calledTwice(tap);
  });

  for (const scenario of ['hybrid', 'multiple', 'display', 'custom cache', 'unsupported']) {
    it(`keeps the original lookup for ${scenario}`, async () => {
      const {driver, all, first, translate} = setup();
      if (scenario === 'hybrid') {
        driver.safari = false;
      } else if (scenario === 'multiple') {
        all.onFirstCall().resolves([util.wrapElement('view'), util.wrapElement('sibling')]);
        all.onSecondCall().resolves([util.wrapElement('view')]);
      } else if (scenario === 'display') {
        await driver.updateSettings({currentDisplayId: 2});
      } else if (scenario === 'custom cache') {
        driver.opts.useNativeCachingStrategy = false;
      } else {
        all.rejects(new Error('unsupported'));
      }
      await translate();
      first.resetHistory();
      all.resetHistory();
      assert.deepEqual(await translate(), {x: 10, y: 30});
      sinon.assert.calledOnce(first);
      sinon.assert.notCalled(all);
      assert.equal(driver._webviewCalibrationCache?.webviewId, null);
    });
  }

  it('drops native references on app, context and WDA settings changes', async () => {
    const {driver, all, translate} = setup();
    await translate();
    await driver.updateSettings({currentDisplayId: 2});
    assert.equal(driver._webviewCalibrationCache?.webviewId, undefined);
    await driver.updateSettings({currentDisplayId: null});
    all.resetHistory();
    await translate();
    sinon.assert.calledOnce(all);
    assert.equal(driver._webviewCalibrationCache?.webviewId, 'view');
    await driver.mobileActivateApp('com.apple.mobilesafari');
    assert.equal(driver._webviewCalibrationCache?.webviewId, undefined);
    await translate();
    assert.equal(driver._webviewCalibrationCache?.webviewId, 'view');
    await driver.setContext('NATIVE_APP');
    assert.equal(driver._webviewCalibrationCache?.webviewId, undefined);
  });
});

describe('web calibration iframe selection', () => {
  for (const outcome of ['attached', 'detached', 'different page', 'different frame']) {
    it(`should preserve only a still-attached frame on the same page (${outcome})`, async () => {
      const driver = new XCUITestDriver({} as any);
      driver.curContext = '123.1';
      driver.curWebFrames = ['app-frame', 'nested-frame'];
      const frames = [...driver.curWebFrames];
      const sandbox = sinon.createSandbox();
      let taps: {x: number; y: number}[] = [];
      const resolveFrame = sinon.stub().callsFake(async (_atom, _args, selectedFrames) => {
        assert.deepEqual(selectedFrames, frames);
        if (outcome === 'detached') {
          throw new Error('Frame no longer exists');
        }
        return true;
      });
      try {
        sandbox.stub(driver, 'waitForAtom').callsFake(async (p: any) => await p);
        sandbox
          .stub(driver, 'findNativeElementOrElements')
          .resolves({'element-6066-11e4-a52e-4f735466cecf': 'webview'});
        sandbox.stub(driver, 'proxyCommand').resolves({x: 0, y: 0, width: 400, height: 600});
        sandbox.stub(driver, 'mobileTap').callsFake(async (x: number, y: number) => {
          taps.push({x, y});
        });
        driver._remote = {
          executeAtom: resolveFrame,
          execute: async (script: string) => {
            if (script === toProgram(injectCalibrationOverlay)) {
              taps = [];
            } else if (script === toProgram(readCalibrationTaps)) {
              return taps;
            } else if (script === toProgram(removeCalibrationOverlay)) {
              // WebKit reports the removal of the calibration iframe. The
              // existing context listener clears all selected frames.
              driver.curWebFrames = outcome === 'different frame' ? ['other-frame'] : [];
              if (outcome === 'different page') {
                driver.curContext = '123.2';
              }
            }
            return {innerWidth: 400, innerHeight: 600};
          },
        } as any;
        await driver.mobileCalibrateWebToRealCoordinatesTranslation();
        assert.deepEqual(
          driver.curWebFrames,
          outcome === 'attached' ? frames : outcome === 'different frame' ? ['other-frame'] : [],
        );
        assert.equal(resolveFrame.callCount, ['attached', 'detached'].includes(outcome) ? 1 : 0);
      } finally {
        sandbox.restore();
      }
    });
  }
});

describe('native web tap atom requests', () => {
  const WEBVIEW_RECT = {x: 0, y: 0, width: 400, height: 600};
  const VIEWPORT = {
    innerWidth: 400,
    innerHeight: 600,
    isScrolledToTop: true,
    visualViewportWidth: 400,
    visualViewportHeight: 600,
    visualViewportOffsetLeft: 0,
    visualViewportOffsetTop: 0,
    visualViewportScale: 1,
  };

  // Seeds an identity calibration matching the (constant) viewport, so the tap
  // coordinates equal the measured web coordinates and nothing recalibrates.
  function seedIdentityCalibration(driver: XCUITestDriver, sandbox: sinon.SinonSandbox) {
    driver.curContext = 'WEBVIEW_tap';
    driver._remote = {execute: async () => VIEWPORT} as any;
    sandbox.stub(driver, 'waitForAtom').callsFake(async (p: any) => await p);
    driver._webviewCalibrationCache = {
      signature: `WEBVIEW_tap::${viewportSignature({...VIEWPORT, orientation: 'PORTRAIT'})}::default`,
      rect: WEBVIEW_RECT,
      data: {offsetX: 0, offsetY: 0, pixelRatioX: 1, pixelRatioY: 1},
    };
  }

  it('waits for the size response before requesting coordinates', async () => {
    const driver = new XCUITestDriver({} as any);
    await driver.updateSettings({nativeWebTapStrict: true});
    const sandbox = sinon.createSandbox();
    let resolveSize!: (value: {width: number; height: number}) => void;
    const size = new Promise<{width: number; height: number}>((resolve) => {
      resolveSize = resolve;
    });
    try {
      seedIdentityCalibration(driver, sandbox);
      sandbox.stub(driver, 'findNativeElementOrElements').resolves({ELEMENT: 'webview'} as any);
      sandbox.stub(driver, 'proxyCommand').resolves(WEBVIEW_RECT);
      sandbox.stub(driver, 'getAtomsElement').returns(util.wrapElement('target'));
      const execute = sandbox.stub(driver, 'executeAtom');
      execute.withArgs('get_size').returns(size);
      execute.withArgs('get_top_left_coordinates').resolves({x: 20, y: 30});
      const tap = sandbox.stub(driver, 'mobileTap').resolves();
      const result = driver.nativeWebTap('target');
      await new Promise((resolve) => setImmediate(resolve));
      try {
        // the staleness check, then the pending size request
        assert.equal(execute.callCount, 2, 'the transport must not receive overlapping atom requests');
        assert.equal(tap.callCount, 0);
      } finally {
        resolveSize({width: 100, height: 80});
        await result;
      }
      assert.equal(execute.callCount, 3);
      assert.ok(tap.calledOnceWithExactly(70, 70));
    } finally {
      sandbox.restore();
    }
  });

  it('does not request coordinates or tap after a size request fails', async () => {
    const driver = new XCUITestDriver({} as any);
    await driver.updateSettings({nativeWebTapStrict: true});
    const sandbox = sinon.createSandbox();
    try {
      seedIdentityCalibration(driver, sandbox);
      sandbox.stub(driver, 'findNativeElementOrElements').resolves({ELEMENT: 'webview'} as any);
      sandbox.stub(driver, 'proxyCommand').resolves(WEBVIEW_RECT);
      sandbox.stub(driver, 'getAtomsElement').returns(util.wrapElement('target'));
      const execute = sandbox.stub(driver, 'executeAtom');
      execute.withArgs('get_size').rejects(new Error('transport failed'));
      const tap = sandbox.stub(driver, 'mobileTap').resolves();
      await assert.rejects(driver.nativeWebTap('target'), /transport failed/);
      assert.equal(execute.withArgs('get_top_left_coordinates').callCount, 0);
      assert.equal(tap.callCount, 0);
    } finally {
      sandbox.restore();
    }
  });

  it('falls back to coordinates without waiting for the implicit timeout when the marked element is not exposed natively', async () => {
    const driver = new XCUITestDriver({} as any);
    driver.sessionId = 'session-id';
    driver.implicitWaitMs = 700;
    const sandbox = sinon.createSandbox();
    try {
      seedIdentityCalibration(driver, sandbox);
      sandbox.stub(driver, 'getAtomsElement').returns(util.wrapElement('target'));
      const execute = sandbox.stub(driver, 'executeAtom');
      execute.withArgs('execute_script').resolves({hadAttribute: false, original: null});
      execute.withArgs('get_size').resolves({width: 100, height: 80});
      execute.withArgs('get_top_left_coordinates').resolves({x: 20, y: 30});
      // the marked element is not exposed natively; the webview lookup used for calibration is
      const proxy = sandbox
        .stub(driver, 'proxyCommand')
        .callsFake(async (path: string, _method: string, body?: any) =>
          path.endsWith('/rect') ? WEBVIEW_RECT : body?.using === 'class name' ? {ELEMENT: 'webview'} : [],
        );
      const tap = sandbox.stub(driver, 'mobileTap').resolves();

      await driver.nativeWebTap('target');

      const markedLookups = proxy.getCalls().filter((c) => (c.args[2] as any)?.using === 'accessibility id');
      assert.equal(markedLookups.length, 1, `expected a single native lookup, got ${markedLookups.length}`);
      assert.ok(tap.calledOnceWithExactly(70, 70));
      assert.equal(driver.implicitWaitMs, 700);
    } finally {
      sandbox.restore();
    }
  });
});

describe('web calibration zoom', () => {
  for (const zoom of [0.8, 1, 1.25, 2]) {
    for (const inFrame of [false, true]) {
      it(`applies the fitted ${zoom}x transform with iframe=${inFrame}`, async () => {
        const driver = new XCUITestDriver({} as any);
        driver.curContext = 'WEBVIEW_zoom';
        driver.curWebFrames = inFrame ? ['frame'] : [];
        const rect = {x: 20, y: 50, width: 400, height: 600};
        const frame = {crossOrigin: false, offsetX: 30, offsetY: 40};
        const state = {
          innerWidth: 400 / zoom,
          innerHeight: 600 / zoom,
          outerWidth: 400,
          outerHeight: 600,
          visualViewportWidth: 400 / zoom,
          visualViewportHeight: 600 / zoom,
          visualViewportOffsetLeft: 0,
          visualViewportOffsetTop: 0,
          visualViewportScale: zoom,
        };
        // A fixed overlay may have a nonzero client rect after visual-viewport panning.
        const overlayRect = {left: -15, top: -80};
        const page: any = {addEventListener() {}, removeEventListener() {}};
        let onClick!: (event: {clientX: number; clientY: number}) => void;
        const overlay = {
          style: {},
          setAttribute() {},
          remove() {},
          getBoundingClientRect: () => overlayRect,
          contentDocument: {
            addEventListener: (_name: string, listener: typeof onClick) => {
              onClick = listener;
            },
          },
        };
        const document = {createElement: () => overlay, documentElement: {appendChild() {}}};
        const sandbox = sinon.createSandbox();
        try {
          sandbox.stub(driver, 'waitForAtom').callsFake(async (p: any) => await p);
          sandbox
            .stub(driver, 'findNativeElementOrElements')
            .resolves({'element-6066-11e4-a52e-4f735466cecf': 'webview'});
          sandbox.stub(driver, 'proxyCommand').callsFake(async (path: string) => (path.endsWith('/rect') ? rect : {}));
          sandbox.stub(driver, 'execute').resolves(frame);
          sandbox.stub(driver, 'mobileTap').callsFake(async (x: number, y: number) => {
            onClick({
              clientX: (x - rect.x) / zoom - overlayRect.left,
              clientY: (y - rect.y) / zoom - overlayRect.top,
            });
          });
          driver._remote = {
            executeAtom: async () => true,
            execute: async (script: string) => {
              if (script === toProgram(injectCalibrationOverlay)) {
                runInNewContext(script, {window: page, document});
                return;
              }
              if (script === toProgram(readCalibrationTaps)) {
                return page.__appiumCalibrationTaps;
              }
              return state;
            },
          } as any;
          // Exercise real calibration and its cached transform, with nonzero offsets.
          for (const point of [
            {x: 100, y: 100},
            {x: 140, y: 180},
          ]) {
            const actual = await driver.translateWebCoords(point.x, point.y);
            const expected = {
              x: rect.x + (point.x + (inFrame ? frame.offsetX : 0)) * zoom,
              y: rect.y + (point.y + (inFrame ? frame.offsetY : 0)) * zoom,
            };
            assert.ok(Math.abs(actual.x - expected.x) < 1e-8, JSON.stringify({actual, expected}));
            assert.ok(Math.abs(actual.y - expected.y) < 1e-8, JSON.stringify({actual, expected}));
          }
        } finally {
          sandbox.restore();
        }
      });
    }
  }
});

describe('web calibration overlay', () => {
  it('attaches to the root element and guards page focus while it is up', async () => {
    const driver = new XCUITestDriver({} as any);
    driver.curContext = 'WEBVIEW_shadow';
    const rect = {x: 20, y: 50, width: 400, height: 600};
    const state = {
      innerWidth: 400,
      innerHeight: 600,
      outerWidth: 400,
      outerHeight: 600,
      isScrolledToTop: true,
      visualViewportWidth: 400,
      visualViewportHeight: 600,
      visualViewportOffsetLeft: 0,
      visualViewportOffsetTop: 0,
      visualViewportScale: 1,
    };
    const guards: {added: unknown[]; removed: unknown[]} = {added: [], removed: []};
    const page: any = {
      addEventListener: (name: string, fn: unknown, capture: boolean) =>
        capture && name === 'mousedown' && guards.added.push(fn),
      removeEventListener: (name: string, fn: unknown, capture: boolean) =>
        capture && name === 'mousedown' && guards.removed.push(fn),
    };
    let onClick!: (event: {clientX: number; clientY: number}) => void;
    let parent: unknown;
    const overlay = {
      style: {},
      setAttribute() {},
      remove() {},
      getBoundingClientRect: () => ({left: 0, top: 0}),
      contentDocument: {
        addEventListener: (_name: string, listener: typeof onClick) => {
          onClick = listener;
        },
      },
    };
    // Body has an open shadow root, so its light DOM children are not rendered.
    const body = {shadowRoot: {}, appendChild: () => (parent = body)};
    const documentElement = {appendChild: () => (parent = documentElement)};
    const document = {createElement: () => overlay, body, documentElement};
    const sandbox = sinon.createSandbox();
    try {
      sandbox.stub(driver, 'waitForAtom').callsFake(async (p: any) => await p);
      sandbox.stub(driver, 'findNativeElementOrElements').resolves({'element-6066-11e4-a52e-4f735466cecf': 'webview'});
      sandbox.stub(driver, 'proxyCommand').callsFake(async (path: string) => (path.endsWith('/rect') ? rect : {}));
      sandbox.stub(driver, 'mobileTap').callsFake(async (x: number, y: number) => {
        if (parent === documentElement) {
          onClick({clientX: x - rect.x, clientY: y - rect.y});
        }
      });
      driver._remote = {
        executeAtom: async () => true,
        execute: async (script: string) => {
          if (script === toProgram(injectCalibrationOverlay)) {
            runInNewContext(script, {window: page, document});
            return;
          }
          if (script === toProgram(removeCalibrationOverlay)) {
            runInNewContext(script, {window: page});
            return;
          }
          if (script === toProgram(readCalibrationTaps)) {
            return page.__appiumCalibrationTaps;
          }
          return state;
        },
      } as any;

      assert.deepEqual(await driver.translateWebCoords(100, 100), {x: 120, y: 150});
      assert.equal(parent, documentElement);
      assert.equal(guards.added.length, 1);
      assert.deepEqual(guards.removed, guards.added);
    } finally {
      sandbox.restore();
    }
  });
  for (const [title, keyboard, expectedY, retry, appId] of [
    ['centers the taps above a docked keyboard', {x: 0, y: 450, width: 400, height: 200}, 250],
    ['centers the taps above a keyboard that ends before the webview', {x: 40, y: 410, width: 320, height: 180}, 230],
    ['keeps the taps at the center when no keyboard is shown', null, 350],
    [
      'keeps the taps at the center when a floating keyboard is at the side',
      {x: 230, y: 380, width: 160, height: 250},
      350,
    ],
    [
      'keeps the taps at the center when the keyboard is in the upper half',
      {x: 0, y: 100, width: 400, height: 200},
      350,
    ],
    [
      'keeps the taps at the center when the keyboard is below the webview',
      {x: 0, y: 700, width: 400, height: 100},
      350,
    ],
    [
      'retries the same points after a missed tap above a docked keyboard in portrait Safari',
      {x: 0, y: 450, width: 400, height: 200},
      250,
      {misses: [2], taps: [243, 257, 243, 257]},
    ],
    [
      'returns to the original anchor after the highest pair misses in landscape Safari',
      {x: 0, y: 213, width: 667, height: 162},
      106.5,
      {misses: [1, 2, 3], taps: [99.5, 71.5, 53.25, 99.5, 113.5]},
    ],
    [
      'moves the next pair up if only the upper tap reaches landscape Safari',
      {x: 0, y: 213, width: 667, height: 162},
      106.5,
      {bottom: 105, taps: [99.5, 113.5, 85.5, 99.5]},
    ],
    ...(
      [
        ['shifts after switching from a native app to Safari', '123', 85.5],
        ['shifts for a Web Inspector proxy hosted by Safari', '456', 85.5],
        ['keeps the same points in a hybrid webview when Safari is also available', '789', 99.5],
      ] as const
    ).map(
      ([title, id, nextY]) =>
        [
          title,
          {x: 0, y: 213, width: 667, height: 162},
          106.5,
          {misses: [2], taps: [99.5, 113.5, nextY, nextY + 14]},
          id,
        ] as const,
    ),
    [
      'retries above the toolbar if neither original point is in the visible strip',
      {x: 0, y: 213, width: 667, height: 162},
      106.5,
      {bottom: 69, taps: [99.5, 71.5, 53.25, 67.25]},
    ],
  ] as const) {
    it(title, async () => {
      const driver = new XCUITestDriver({} as any);
      driver.curContext = appId ? `${appId}.1` : 'WEBVIEW_keyboard';
      const rect =
        keyboard && keyboard.width > 400
          ? {x: 0, y: 0, width: 667, height: 375}
          : {x: 0, y: 50, width: 400, height: 600};
      const state = {
        innerWidth: rect.width,
        innerHeight: rect.height,
        outerWidth: rect.width,
        outerHeight: rect.height,
        isScrolledToTop: true,
        visualViewportWidth: rect.width,
        visualViewportHeight: retry && 'bottom' in retry ? retry.bottom : rect.height,
        visualViewportOffsetLeft: 0,
        visualViewportOffsetTop: 0,
        visualViewportScale: 1,
      };
      const page: any = {addEventListener() {}, removeEventListener() {}};
      let onClick!: (event: {clientX: number; clientY: number}) => void;
      const overlay = {
        style: {},
        setAttribute() {},
        remove() {},
        getBoundingClientRect: () => ({left: 0, top: 0}),
        contentDocument: {
          addEventListener: (_name: string, listener: typeof onClick) => {
            onClick = listener;
          },
        },
      };
      const document = {createElement: () => overlay, documentElement: {appendChild() {}}};
      const taps: number[] = [];
      const sandbox = sinon.createSandbox();
      try {
        const clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
        sandbox.stub(driver, 'isSafari').returns(!appId);
        sandbox.stub(driver, 'waitForAtom').callsFake(async (p: any) => await p);
        sandbox
          .stub(driver, 'findNativeElementOrElements')
          .callsFake((async (_by: string, value: string) =>
            value === 'XCUIElementTypeKeyboard'
              ? keyboard
                ? [{'element-6066-11e4-a52e-4f735466cecf': 'keyboard'}]
                : []
              : {'element-6066-11e4-a52e-4f735466cecf': 'webview'}) as any);
        sandbox
          .stub(driver, 'proxyCommand')
          .callsFake(async (path: string) =>
            path.includes('/keyboard/') ? keyboard : path.endsWith('/rect') ? rect : {},
          );
        sandbox.stub(driver, 'mobileTap').callsFake(async (x: number, y: number) => {
          taps.push(y);
          if (retry && ('misses' in retry ? retry.misses.some((n) => n === taps.length) : y >= retry.bottom)) {
            return;
          }
          onClick({clientX: x - rect.x, clientY: y - rect.y});
        });
        driver._remote = {
          appDict: {
            'PID:123': {bundleId: 'com.apple.mobilesafari'},
            'PID:456': {bundleId: 'com.apple.WebKit.WebContent', isProxy: true, hostId: 'PID:123'},
            'PID:789': {bundleId: 'com.example.app'},
          },
          executeAtom: async () => true,
          execute: async (script: string) => {
            if (script === toProgram(injectCalibrationOverlay)) {
              runInNewContext(script, {window: page, document});
              return;
            }
            if (script === toProgram(readCalibrationTaps)) {
              return page.__appiumCalibrationTaps;
            }
            return state;
          },
        } as any;

        const translated = driver.translateWebCoords(100, 30);
        const [result] = await Promise.all([translated, clock.runAllAsync()]);
        assert.deepEqual(result, {x: 100 + rect.x, y: 30 + rect.y});
        assert.deepEqual(taps, retry?.taps ?? [expectedY - 7, expectedY + 7]);
      } finally {
        sandbox.restore();
      }
    });
  }
});
