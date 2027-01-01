import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {runInNewContext} from 'node:vm';

import {util} from 'appium/support.js';
import sinon from 'sinon';

import {viewportSignature} from '../../../lib/commands/web-native-bridge.js';
import {XCUITestDriver} from '../../../lib/driver.js';
import {
  injectCalibrationOverlay,
  readCalibrationTaps,
  removeCalibrationOverlay,
} from '../../../lib/page-scripts/calibration.js';
import {toProgram} from '../../../lib/page-scripts/serialize.js';

describe('web calibration native geometry', () => {
  for (const change of ['position', 'size', 'display', 'reset', 'unchanged', 'null timeout']) {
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
        sandbox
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
      signature:
        `WEBVIEW_tap::${viewportSignature({...VIEWPORT, orientation: 'PORTRAIT'})}::` +
        JSON.stringify([null, WEBVIEW_RECT.x, WEBVIEW_RECT.y, WEBVIEW_RECT.width, WEBVIEW_RECT.height]),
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
