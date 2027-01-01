import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {runInNewContext} from 'node:vm';

import * as calibration from '../../lib/page-scripts/calibration.js';
import * as element from '../../lib/page-scripts/element.js';
import {toFunctionBody, toProgram} from '../../lib/page-scripts/serialize.js';
import * as windowScripts from '../../lib/page-scripts/window.js';

/** Runs a script like the page does: from its source only, without access to its module. */
function run(script: (...args: any[]) => unknown, globals: object, args: unknown[] = []): any {
  const result = runInNewContext(`(function () {${toFunctionBody(script)}}).apply(null, args)`, {...globals, args});
  // Drop the prototypes of the other realm
  return result === undefined ? result : JSON.parse(JSON.stringify(result));
}

function fakeElement(attributes: Record<string, string> = {}, rect = {left: 10, top: 20, width: 100, height: 40}) {
  return {
    getAttribute: (name: string) => attributes[name] ?? null,
    hasAttribute: (name: string) => name in attributes,
    setAttribute: (name: string, value: string) => (attributes[name] = value),
    removeAttribute: (name: string) => delete attributes[name],
    getBoundingClientRect: () => rect,
    attributes,
  };
}

describe('page scripts', function () {
  describe('markElementForNativeTap', function () {
    const globals = {window: {getComputedStyle: () => ({display: 'block', visibility: 'visible'})}};

    it('replaces the aria-label and returns the previous state', function () {
      const el = fakeElement({'aria-label': 'Send'});
      assert.deepStrictEqual(run(element.markElementForNativeTap, globals, [el, 'id']), {
        hadAttribute: true,
        original: 'Send',
      });
      assert.strictEqual(el.attributes['aria-label'], 'id');
    });

    for (const [title, el, style] of [
      ['aria-hidden', fakeElement({'aria-hidden': 'true'}), {}],
      ['zero-size', fakeElement({}, {left: 0, top: 0, width: 0, height: 0}), {}],
      ['invisible', fakeElement(), {visibility: 'hidden'}],
    ] as const) {
      it(`leaves an ${title} element alone`, function () {
        const result = run(element.markElementForNativeTap, {window: {getComputedStyle: () => style}}, [el, 'id']);
        assert.strictEqual(result, null);
        assert.strictEqual(el.attributes['aria-label' as keyof typeof el.attributes], undefined);
      });
    }
  });

  it('restoreElementAriaLabel restores or removes the label', function () {
    const el = fakeElement({'aria-label': 'id'});
    run(element.restoreElementAriaLabel, {}, [el, true, 'Send']);
    assert.strictEqual(el.attributes['aria-label'], 'Send');
    run(element.restoreElementAriaLabel, {}, [el, false, null]);
    assert.strictEqual(el.hasAttribute('aria-label'), false);
  });

  it('getInViewCenterPoint returns the center of the visible part', function () {
    const globals = {
      window: {scrollX: 0, scrollY: 0},
      document: {documentElement: {clientWidth: 60, clientHeight: 800}},
      MouseEvent: class {
        pageX = 0;
        pageY = 0;
      },
    };
    assert.deepStrictEqual(run(element.getInViewCenterPoint, globals, [fakeElement()]), {x: 35, y: 40});
    const outside = fakeElement({}, {left: 70, top: 20, width: 10, height: 10});
    assert.strictEqual(run(element.getInViewCenterPoint, globals, [outside]), null);
  });

  it('triggerInputEvent resets the value tracker and dispatches an input event', function () {
    const calls: unknown[] = [];
    class Event {
      constructor(readonly type: string) {}
    }
    const input = {
      _valueTracker: {setValue: (value: string) => calls.push(value)},
      dispatchEvent: (event: Event) => calls.push(event.type),
    };
    run(element.triggerInputEvent, {Event}, [input]);
    assert.deepStrictEqual(calls, ['', 'input']);
  });

  it('readWindowRect reports the window geometry', function () {
    const window = {screenX: 0, screenY: 5, innerWidth: 390, innerHeight: 700};
    assert.deepStrictEqual(run(windowScripts.readWindowRect, {window}), {x: 0, y: 5, width: 390, height: 700});
  });

  it('readScrollOffset takes the largest offset', function () {
    const globals = {
      window: {pageXOffset: 0, pageYOffset: 10},
      document: {documentElement: {scrollLeft: 3, scrollTop: 0}, body: {scrollLeft: 0, scrollTop: 20}},
    };
    assert.deepStrictEqual(run(windowScripts.readScrollOffset, globals), [3, 20]);
  });

  it('readViewportState falls back to the layout viewport', function () {
    const globals = {
      window: {innerWidth: 390, innerHeight: 700},
      document: {documentElement: {scrollTop: 0}, body: {scrollTop: 0}},
    };
    const state = runInNewContext(toProgram(calibration.readViewportState), globals);
    assert.deepStrictEqual([state.visualViewportWidth, state.visualViewportHeight], [390, 700]);
    assert.strictEqual(state.isScrolledToTop, true);
  });

  describe('readFrameChainOffset', function () {
    const top: any = {};
    top.top = top;
    const frame = (parent: any, frameElement: unknown) => ({top, parent, frameElement});
    const rect = (left: number, top_: number) => ({getBoundingClientRect: () => ({left, top: top_})});

    it('sums the offsets of the ancestor frames', function () {
      const window = frame(frame(top, rect(1, 2)), rect(10, 20));
      assert.deepStrictEqual(run(calibration.readFrameChainOffset, {window}), {
        crossOrigin: false,
        offsetX: 11,
        offsetY: 22,
      });
    });

    it('reports a cross-origin frame', function () {
      const window = frame(top, null);
      assert.deepStrictEqual(run(calibration.readFrameChainOffset, {window}), {crossOrigin: true});
    });
  });

  it('injectCalibrationOverlay leaves nothing behind if the iframe has no document', function () {
    const calls: string[] = [];
    const overlay = {contentDocument: null, style: {}, setAttribute() {}, remove: () => calls.push('remove')};
    // State left by a previous attempt whose cleanup never ran
    const window = {
      addEventListener: () => calls.push('addEventListener'),
      removeEventListener: () => calls.push('removeEventListener'),
      __appiumCalibrationOverlay: {remove: () => calls.push('removePrevious')},
      __appiumCalibrationTaps: [{x: 1, y: 2}],
      __appiumCalibrationFocusGuard: () => {},
    };
    const document = {createElement: () => overlay, documentElement: {appendChild: () => calls.push('append')}};
    assert.throws(
      () => runInNewContext(toProgram(calibration.injectCalibrationOverlay), {window, document}),
      /Cannot access the document/,
    );
    assert.deepStrictEqual(calls, ['removePrevious', 'removeEventListener', 'append', 'remove']);
    assert.strictEqual(runInNewContext(toProgram(calibration.readCalibrationTaps), {window}).length, 0);
    assert.deepStrictEqual(Object.keys(window), ['addEventListener', 'removeEventListener']);
  });

  it('readCalibrationTaps and removeCalibrationOverlay work without an overlay', function () {
    const window = {};
    assert.deepStrictEqual(runInNewContext(toProgram(calibration.readCalibrationTaps), {window}).length, 0);
    runInNewContext(toProgram(calibration.removeCalibrationOverlay), {window});
  });
});
