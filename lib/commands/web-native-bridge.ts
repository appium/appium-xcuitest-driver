import type {Element, Position, Rect, Size} from '@appium/types';
import {errors, isErrorType} from 'appium/driver.js';
import {util} from 'appium/support.js';
import {retryInterval} from 'asyncbox';

import type {XCUITestDriver} from '../driver.js';
import type {CalibrationCacheEntry, CalibrationData, CalibrationSample, ViewportState} from '../types.js';
import {isEmpty, toErrorMessage, withoutImplicitWait} from '../utils/index.js';
import {requireWebContext} from './helpers/guards.js';
import type {AtomsElement} from './types.js';

declare module '../driver.js' {
  interface XCUITestDriver {
    clickWebCoords(...args: Parameters<typeof clickWebCoords>): ReturnType<typeof clickWebCoords>;
    nativeWebTap(...args: Parameters<typeof nativeWebTap>): ReturnType<typeof nativeWebTap>;
    translateWebCoords(...args: Parameters<typeof translateWebCoords>): ReturnType<typeof translateWebCoords>;
    translateMeasuredWebCoords(
      ...args: Parameters<typeof translateMeasuredWebCoords>
    ): ReturnType<typeof translateMeasuredWebCoords>;
    mobileCalibrateWebToRealCoordinatesTranslation(
      ...args: Parameters<typeof mobileCalibrateWebToRealCoordinatesTranslation>
    ): ReturnType<typeof mobileCalibrateWebToRealCoordinatesTranslation>;
  }
}

// Native taps used to fit the calibration transform are placed this many
// pixels away (in native screen coordinates) from the webview's center point.
const CALIBRATION_TAP_DELTA_PX = 7;
const CALIBRATION_RETRIES = 6;
const CALIBRATION_RETRY_INTERVAL_MS = 500;
// How many times an element is re-measured if the viewport shifts under it.
const MAX_MEASURE_ATTEMPTS = 3;

// A native tap resolves once WDA has dispatched the touch, which can race
// the webview's own JS click handler recording it; poll briefly rather than
// reading back exactly once.
const CALIBRATION_TAP_READBACK_RETRIES = 10;
const CALIBRATION_TAP_READBACK_INTERVAL_MS = 100;

// Window-scoped property names the calibration overlay uses to stash its
// state across the several `execute_script` round trips a calibration takes.
const CALIBRATION_OVERLAY_MARKER = '__appiumCalibrationOverlay';
const CALIBRATION_TAPS_MARKER = '__appiumCalibrationTaps';
const CALIBRATION_FOCUS_GUARD_MARKER = '__appiumCalibrationFocusGuard';

// Injects a temporary, full-viewport, click-capturing overlay into the
// current DOM. This is what lets calibration be fitted against whatever
// chrome/scroll/orientation state the page is actually in, without
// navigating away from the page under test.
//
// The overlay is a same-origin, srcless iframe rather than a plain element:
// a plain element would still be part of the host document's own event
// path, so any pre-existing capture- or bubble-phase listener the page under
// test has registered on window/document/body would still observe (and
// could react to) the two synthetic calibration clicks. A click that lands
// inside an iframe's own content document never propagates into the parent
// document's event path at all, so this isolates calibration from the page
// under test completely, regardless of what listeners it has installed.
//
// Always tears down and rebuilds from scratch (rather than reusing an
// existing overlay/taps array) so that a retry after a failed attempt can
// never inherit stale taps left over from a previous attempt whose cleanup
// call didn't actually reach the page (e.g. a transport hiccup).
//
// This and the next 3 scripts are sent via `this.remote.execute` (see the
// private helpers below), which evaluates them as a bare program, not a
// function body - unlike the `execute_script` atom, it does not tolerate a
// top-level `return`. Wrapped in an IIFE so they can use one anyway.
const INJECT_CALIBRATION_OVERLAY_SCRIPT = `(function () {
  if (window.${CALIBRATION_OVERLAY_MARKER}) {
    window.${CALIBRATION_OVERLAY_MARKER}.remove();
  }
  if (window.${CALIBRATION_FOCUS_GUARD_MARKER}) {
    window.removeEventListener('mousedown', window.${CALIBRATION_FOCUS_GUARD_MARKER}, true);
  }
  var overlay = document.createElement('iframe');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.tabIndex = -1;
  overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;' +
    'margin:0;padding:0;border:0;background:transparent;z-index:2147483647;';
  window.${CALIBRATION_TAPS_MARKER} = [];
  // Not body: a shadow root on body hides its light DOM children.
  document.documentElement.appendChild(overlay);
  var taps = window.${CALIBRATION_TAPS_MARKER};
  // Keep focus where it is, so calibration doesn't blur an active input and dismiss the keyboard.
  // Guard the page too: a tap can hit it before the new overlay becomes hit-testable.
  var keepFocus = function (e) { e.preventDefault(); };
  window.${CALIBRATION_FOCUS_GUARD_MARKER} = keepFocus;
  window.addEventListener('mousedown', keepFocus, true);
  overlay.contentDocument.addEventListener('mousedown', keepFocus, true);
  overlay.contentDocument.addEventListener('click', function (e) {
    // Match the parent-page client coordinates used by element geometry atoms.
    // A fixed iframe can move relative to that viewport when Safari zooms/pans.
    var rect = overlay.getBoundingClientRect();
    taps.push({x: e.clientX + rect.left, y: e.clientY + rect.top});
  }, true);
  window.${CALIBRATION_OVERLAY_MARKER} = overlay;
})();`;

const REMOVE_CALIBRATION_OVERLAY_SCRIPT = `(function () {
  if (window.${CALIBRATION_FOCUS_GUARD_MARKER}) {
    window.removeEventListener('mousedown', window.${CALIBRATION_FOCUS_GUARD_MARKER}, true);
    delete window.${CALIBRATION_FOCUS_GUARD_MARKER};
  }
  if (window.${CALIBRATION_OVERLAY_MARKER}) {
    window.${CALIBRATION_OVERLAY_MARKER}.remove();
    delete window.${CALIBRATION_OVERLAY_MARKER};
    delete window.${CALIBRATION_TAPS_MARKER};
  }
})();`;

// Returns every tap the overlay has observed so far, so the caller can
// correlate a specific tap by index instead of trusting that the most
// recently pushed entry corresponds to the tap it just issued (a native tap
// resolves once WDA dispatches the touch, not once the webview's click
// handler has necessarily run and recorded it).
const READ_CALIBRATION_TAPS_SCRIPT = `(function () {
  return window.${CALIBRATION_TAPS_MARKER} || [];
})();`;

const READ_VIEWPORT_STATE_SCRIPT = `(function () {
  var vv = window.visualViewport;
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    isScrolledToTop: document.documentElement.scrollTop === 0 && document.body.scrollTop === 0,
    visualViewportWidth: vv ? vv.width : window.innerWidth,
    visualViewportHeight: vv ? vv.height : window.innerHeight,
    visualViewportOffsetLeft: vv ? vv.offsetLeft : 0,
    visualViewportOffsetTop: vv ? vv.offsetTop : 0,
    visualViewportScale: vv ? vv.scale : 1,
  };
})();`;

// Sums each ancestor iframe's own getBoundingClientRect() offset up to the
// top document, giving the current frame's offset in top-page coordinates.
// `frameElement` is null for a cross-origin frame, which doubles as that signal.
const READ_FRAME_CHAIN_OFFSET_SCRIPT = `
  var w = window;
  var offsetX = 0;
  var offsetY = 0;
  while (w !== w.top) {
    var fe = w.frameElement;
    if (!fe) {
      return {crossOrigin: true};
    }
    var rect = fe.getBoundingClientRect();
    offsetX += rect.left;
    offsetY += rect.top;
    w = w.parent;
  }
  return {crossOrigin: false, offsetX: offsetX, offsetY: offsetY};
`;

// Marks arguments[0] with a throwaway `aria-label` (WebKit reflects this
// into the native accessibility label) so it can be looked up unambiguously
// by `findNativeElementOrElements('accessibility id', uuid)`. Returns null
// for elements that are genuinely inaccessible (aria-hidden, invisible, or
// not yet painted) so the caller can fall through to coordinate-based
// tapping; otherwise returns what the element's `aria-label` was before, so
// it can be restored afterwards.
const MARK_ELEMENT_FOR_NATIVE_TAP_SCRIPT = `
  var el = arguments[0];
  var uuid = arguments[1];
  if (!el || el.getAttribute('aria-hidden') === 'true') {
    return null;
  }
  var rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  var style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return null;
  }
  var hadAttribute = el.hasAttribute('aria-label');
  var original = hadAttribute ? el.getAttribute('aria-label') : null;
  el.setAttribute('aria-label', uuid);
  return {hadAttribute: hadAttribute, original: original};
`;

const RESTORE_ELEMENT_ARIA_LABEL_SCRIPT = `
  var el = arguments[0];
  var hadAttribute = arguments[1];
  var original = arguments[2];
  if (!el) {
    return;
  }
  if (hadAttribute) {
    el.setAttribute('aria-label', original);
  } else {
    el.removeAttribute('aria-label');
  }
`;

// ---- exported commands ----

/**
 * Computes the affine transform (`native = offset + ratio * web`) that best
 * fits a set of native/web coordinate sample pairs, independently per axis.
 * With exactly 2 samples this reduces to the same 2-point calculation the
 * driver has always used; with more it's an ordinary least-squares fit,
 * which lets calibration become more robust in the future without changing
 * the shape of the result.
 *
 * Pure and driver-independent so it can be unit tested directly.
 *
 * @param samples - At least 2 native/web coordinate pairs
 * @throws {Error} If fewer than 2 samples are given, or the samples don't
 *   vary enough along an axis to fit a transform (e.g. all web x values equal)
 */
export function fitAffineTransform(samples: readonly CalibrationSample[]): CalibrationData {
  if (samples.length < 2) {
    throw new Error(
      `At least 2 calibration samples are required to fit a coordinates transform, got ${samples.length}`,
    );
  }

  const fitAxis = (nativeValues: number[], webValues: number[]): {offset: number; ratio: number} => {
    const n = webValues.length;
    const webMean = webValues.reduce((sum, v) => sum + v, 0) / n;
    const nativeMean = nativeValues.reduce((sum, v) => sum + v, 0) / n;
    let numerator = 0;
    let denominator = 0;
    for (let i = 0; i < n; i++) {
      const webDelta = webValues[i] - webMean;
      numerator += webDelta * (nativeValues[i] - nativeMean);
      denominator += webDelta * webDelta;
    }
    if (denominator === 0) {
      throw new Error('Cannot fit a coordinates transform: the calibration samples do not vary enough along this axis');
    }
    const ratio = numerator / denominator;
    return {offset: nativeMean - ratio * webMean, ratio};
  };

  const xFit = fitAxis(
    samples.map((s) => s.native.x),
    samples.map((s) => s.web.x),
  );
  const yFit = fitAxis(
    samples.map((s) => s.native.y),
    samples.map((s) => s.web.y),
  );

  return {
    offsetX: xFit.offset,
    offsetY: yFit.offset,
    pixelRatioX: xFit.ratio,
    pixelRatioY: yFit.ratio,
  };
}

/**
 * Builds the cache key `translateWebCoords` uses to decide whether a
 * previously fitted calibration transform is still valid. Rotating the
 * device, resizing the viewport (e.g. the on-screen keyboard appearing), or
 * scrolling away from the top of the page can all change how web
 * coordinates map to native ones, so any change to this signature should
 * invalidate the cache.
 *
 * Pure and driver-independent so it can be unit tested directly.
 */
export function viewportSignature(state: ViewportState): string {
  // Offsets are rounded: Safari reports sub-pixel jitter (e.g. -0.34 vs 0) that doesn't affect taps.
  const vv =
    `${state.visualViewportWidth}x${state.visualViewportHeight}` +
    `@${Math.round(state.visualViewportOffsetLeft)},${Math.round(state.visualViewportOffsetTop)}x${state.visualViewportScale}`;
  return `${state.orientation}:${state.innerWidth}x${state.innerHeight}:${state.isScrolledToTop ? 'top' : 'scrolled'}:${vv}`;
}

/**
 * Clicks at the specified web coordinates.
 *
 * Coordinates are automatically translated from web to native coordinates.
 *
 * @param x - X coordinate in web space
 * @param y - Y coordinate in web space
 */
export async function clickWebCoords(this: XCUITestDriver, x: number, y: number): Promise<void> {
  const {x: translatedX, y: translatedY} = await this.translateWebCoords(x, y);
  await this.mobileTap(translatedX, translatedY);
}

/**
 * Performs a native tap on a web element.
 *
 * Attempts to use a simple native tap first, falling back to coordinate-based tapping if needed.
 *
 * @param el - Element to tap
 */
export async function nativeWebTap(this: XCUITestDriver, el: Element | string): Promise<void> {
  const atomsElement = this.getAtomsElement(el);

  // if strict native tap, do not try to do it with WDA directly
  if (!this.settings.getSettings().nativeWebTapStrict && (await tapWebElementNatively.bind(this)(atomsElement))) {
    return;
  }
  // the atoms reject a stale element: find that out before a costly calibration
  try {
    await this.executeAtom('execute_script', ['return true;', [atomsElement]]);
  } catch (err) {
    if (isErrorType(err, errors.StaleElementReferenceError)) {
      throw err;
    }
    this.log.debug(`Could not check the element before calibrating: ${toErrorMessage(err)}`);
  }
  this.log.warn('Unable to do simple native web tap. Attempting to convert coordinates');

  const {x, y} = await this.translateMeasuredWebCoords(() => measureElementCenter.call(this, atomsElement));
  await this.mobileTap(x, y);
}

/**
 * Translates web coordinates to native screen coordinates.
 *
 * Always uses a calibration transform, automatically (re)fitting one via
 * {@linkcode getOrCreateWebviewCalibration} whenever the cached one no
 * longer matches the current orientation/size/scroll state. That transform
 * is fitted against the top-level page, so `x`/`y` are first shifted by the
 * current sub-frame's offset (see {@linkcode getFrameChainOffset}), if any.
 *
 * @param x - X coordinate in web space
 * @param y - Y coordinate in web space
 * @returns Translated position in native coordinates
 * @throws {Error} If no WebView is found, if calibration fails, or if the
 *   current frame (or one of its ancestors) has a different origin than the
 *   top-level page
 */
export async function translateWebCoords(this: XCUITestDriver, x: number, y: number): Promise<Position> {
  this.log.debug(`Translating web coordinates (${JSON.stringify({x, y})}) to native coordinates`);

  const {data} = await getOrCreateWebviewCalibration.call(this);
  return await applyCalibration.call(this, data, x, y);
}

/**
 * Translates web coordinates to native screen coordinates, measuring them for the current viewport.
 *
 * @param measure - Returns the web coordinates; called again if the viewport changes meanwhile
 * @returns Translated position in native coordinates
 * @throws {Error} If the viewport keeps changing, or for the reasons of {@linkcode translateWebCoords}
 */
export async function translateMeasuredWebCoords(
  this: XCUITestDriver,
  measure: () => Promise<Position>,
): Promise<Position> {
  // Calibrate first, as calibration can change the viewport; re-measure if it moves again.
  for (let attempt = 1; attempt <= MAX_MEASURE_ATTEMPTS; attempt++) {
    const {signature, data} = await getOrCreateWebviewCalibration.call(this);
    const {x, y} = await measure();
    const currentSignature = await withoutImplicitWait(this, () => computeViewportSignature.call(this));
    if (currentSignature === signature) {
      return await applyCalibration.call(this, data, x, y);
    }
    this.log.debug(
      `The viewport changed while measuring the element (attempt ${attempt}/${MAX_MEASURE_ATTEMPTS}): ` +
        `'${signature}' -> '${currentSignature}'`,
    );
  }
  throw new Error(
    `Cannot locate the web element on the screen: the page viewport kept changing while measuring it ` +
      `(${MAX_MEASURE_ATTEMPTS} attempts). Wait for the page to settle ` +
      `(e.g. keyboard or toolbar animations) or hide the keyboard, then retry.`,
  );
}

/**
 * Primes (or refreshes) the calibration transform that `translateWebCoords`
 * fits and applies automatically for every native web tap. Calibration
 * happens transparently as soon as it's needed, so calling this explicitly
 * is optional; it's useful mainly to warm the cache ahead of a
 * timing-sensitive interaction, or to force a fresh fit without waiting for
 * the viewport signature to change.
 *
 * Measures against the current page in place, without navigating away from
 * it, so it is safe to call without losing web app state, and works
 * identically for Safari and hybrid-app webviews.
 *
 * @returns Calibration data with offset and pixel ratio information
 * @throws {errors.NotImplementedError} If not in a web context
 */
export async function mobileCalibrateWebToRealCoordinatesTranslation(this: XCUITestDriver): Promise<CalibrationData> {
  requireWebContext(this, 'This API can only be called from a web context');

  const {data: result} = await getOrCreateWebviewCalibration.call(this, true);
  return {
    ...result,
    offsetX: Math.round(result.offsetX),
    offsetY: Math.round(result.offsetY),
  };
}

// ---- private helpers ----

/**
 * Finds the current native XCUIElementTypeWebView and returns its rect.
 * Used to pick native points to tap during calibration.
 *
 * A single attempt: this is only ever called from inside
 * {@linkcode performCalibration}'s own retry loop, so retrying here too
 * would just compound into an excessive worst-case number of attempts.
 */
async function findWebviewRect(this: XCUITestDriver): Promise<Rect> {
  let webview: Element | undefined | string;
  try {
    webview = await this.findNativeElementOrElements('class name', 'XCUIElementTypeWebView', false);
  } catch {}

  if (!webview) {
    throw new Error(`No WebView found. Unable to calibrate web coordinates for native web tap.`);
  }

  webview = util.unwrapElement(webview);
  return (await this.proxyCommand(`/element/${webview}/rect`, 'GET')) as Rect;
}

/**
 * Reads the signals that make up the current {@linkcode ViewportState} and
 * combines them with the current context into a cache key. The context is
 * included on top of what the plan's signature covers, because switching to
 * a different webview is itself a reason any previously fitted transform no
 * longer applies.
 *
 * Uses `this.remote.execute` (not `this.execute`) to always read the
 * top-level page's viewport, regardless of the current frame.
 */
async function computeViewportSignature(this: XCUITestDriver): Promise<string> {
  const state = await this.waitForAtom(
    this.remote.execute<Omit<ViewportState, 'orientation'>>(READ_VIEWPORT_STATE_SCRIPT),
  );
  const orientation: ViewportState['orientation'] = state.innerHeight >= state.innerWidth ? 'PORTRAIT' : 'LANDSCAPE';
  const {x, y, width, height} = await findWebviewRect.call(this);
  const {currentDisplayId} = this.settings.getSettings();
  // Equal CSS viewports can occupy different native windows or displays.
  return `${this.curContext ?? ''}::${viewportSignature({...state, orientation})}::${JSON.stringify([currentDisplayId ?? null, x, y, width, height])}`;
}

/**
 * Fits a fresh web-to-native calibration transform by injecting a temporary,
 * full-viewport click-capturing overlay into the current DOM, tapping it
 * twice through WDA, and reading back the web coordinates each tap was
 * observed at. This never navigates away from the page under test, and
 * measures whatever chrome (or lack of it) is actually on screen right now,
 * so it works the same way for Safari and hybrid-app webviews alike.
 *
 * Uses `this.remote.execute` (not `this.execute`) to always fit against the
 * top-level page, regardless of the current frame; {@linkcode translateWebCoords}
 * adds a sub-frame's own offset (via {@linkcode getFrameChainOffset}) on top.
 */
async function performCalibration(this: XCUITestDriver): Promise<CalibrationCacheEntry> {
  const context = this.curContext;
  const frames = [...this.curWebFrames];
  let entry: CalibrationCacheEntry | undefined;
  await retryInterval(CALIBRATION_RETRIES, CALIBRATION_RETRY_INTERVAL_MS, async () => {
    const rect = await findWebviewRect.call(this);
    const centerX = rect.x + rect.width / 2;
    const anchorY = await getCalibrationAnchorY.call(this, rect);

    await this.waitForAtom(this.remote.execute(INJECT_CALIBRATION_OVERLAY_SCRIPT));
    try {
      const samples: CalibrationSample[] = [];
      for (const [i, sign] of [-1, 1].entries()) {
        const nativeX = centerX + sign * CALIBRATION_TAP_DELTA_PX;
        const nativeY = anchorY + sign * CALIBRATION_TAP_DELTA_PX;
        await this.mobileTap(nativeX, nativeY);
        // Correlate by index rather than trusting "the last entry in the
        // array" to be this tap's: WDA's tap response can resolve before the
        // webview's own click handler has run and recorded it.
        const expectedCount = i + 1;
        const taps = (await retryInterval(
          CALIBRATION_TAP_READBACK_RETRIES,
          CALIBRATION_TAP_READBACK_INTERVAL_MS,
          async () => {
            const result = await this.waitForAtom(this.remote.execute<Position[]>(READ_CALIBRATION_TAPS_SCRIPT));
            if (!Array.isArray(result) || result.length < expectedCount) {
              throw new Error('The calibration overlay has not observed this tap yet');
            }
            return result;
          },
        )) as Position[];
        const web = taps[expectedCount - 1];
        if (!web || !Number.isFinite(web.x) || !Number.isFinite(web.y)) {
          throw new Error('The calibration overlay did not observe the expected click event');
        }
        samples.push({native: {x: nativeX, y: nativeY}, web});
      }
      const data = fitAffineTransform(samples);
      const signature = await computeViewportSignature.call(this);
      entry = {signature, data};
    } finally {
      try {
        await this.waitForAtom(this.remote.execute(REMOVE_CALIBRATION_OVERLAY_SCRIPT));
      } catch (err) {
        // Don't let a cleanup hiccup mask a real error from the try block
        // above, or abort the retry loop on its own; the overlay-inject
        // script tears down and rebuilds from scratch regardless, so a
        // failed removal here doesn't corrupt the next attempt.
        this.log.debug(`Failed to remove the calibration overlay: ${toErrorMessage(err)}`);
      }
      // Removing our overlay iframe emits Page.frameDetached. The remote debugger
      // currently reports this without identifying the detached frame, so the
      // context listener clears even an unrelated, still-attached app frame.
      // Resolve the original chain after cleanup before restoring it. Never
      // resurrect a detached frame or carry frame selection into a different page.
      if (frames.length && this.curContext === context && isEmpty(this.curWebFrames)) {
        try {
          await this.waitForAtom(this.remote.executeAtom('execute_script', ['return true;', []], frames));
          if (this.curContext === context && isEmpty(this.curWebFrames)) {
            this.curWebFrames = [...frames];
          }
        } catch (err) {
          this.log.debug(`Could not restore the frame after calibration: ${toErrorMessage(err)}`);
        }
      }
    }
  });
  return entry as CalibrationCacheEntry;
}

/**
 * Returns the native Y to calibrate around: the webview's center, or the center of the part
 * above a keyboard that covers the middle of its lower half (the keyboard and its toolbars would swallow the taps otherwise).
 * On iOS 27, the frame of a docked keyboard can end above the bottom of the screen.
 */
async function getCalibrationAnchorY(this: XCUITestDriver, rect: Rect): Promise<number> {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  try {
    const keyboards = await withoutImplicitWait(this, () =>
      this.findNativeElementOrElements('class name', 'XCUIElementTypeKeyboard', true),
    );
    if (!keyboards.length) {
      return centerY;
    }
    const kb = (await this.proxyCommand(`/element/${util.unwrapElement(keyboards[0])}/rect`, 'GET')) as Rect;
    const coversWebview =
      kb.x < centerX &&
      kb.x + kb.width > centerX &&
      kb.y > rect.y &&
      kb.y < rect.y + rect.height &&
      kb.y + kb.height / 2 > centerY;
    return coversWebview ? rect.y + (kb.y - rect.y) / 2 : centerY;
  } catch (err) {
    this.log.debug(`Could not look up the keyboard, calibrating at the center: ${toErrorMessage(err)}`);
    return centerY;
  }
}

/** Result of {@linkcode READ_FRAME_CHAIN_OFFSET_SCRIPT}. */
type FrameChainOffset = {crossOrigin: true} | {crossOrigin: false; offsetX: number; offsetY: number};

/**
 * Offset of the current frame's viewport origin from the top-level page's,
 * for converting a frame-relative coordinate into the top-level-relative
 * space {@linkcode performCalibration} fits against.
 */
async function getFrameChainOffset(this: XCUITestDriver): Promise<FrameChainOffset> {
  if (isEmpty(this.curWebFrames)) {
    return {crossOrigin: false, offsetX: 0, offsetY: 0};
  }
  return await this.execute<FrameChainOffset>(READ_FRAME_CHAIN_OFFSET_SCRIPT);
}

/**
 * Returns the center of a web element in web (client) coordinates.
 * The atom requests are sequential: concurrent ones can leave a response
 * unresolved on the real-device Web Inspector transport (also inside iframes).
 */
async function measureElementCenter(this: XCUITestDriver, atomsElement: AtomsElement): Promise<Position> {
  const size = (await this.executeAtom('get_size', [atomsElement])) as Size;
  const {x, y} = (await this.executeAtom('get_top_left_coordinates', [atomsElement])) as Position;
  return {x: x + size.width / 2, y: y + size.height / 2};
}

/**
 * Applies a fitted calibration to web coordinates, first shifting them by the
 * current sub-frame's offset (see {@linkcode getFrameChainOffset}), if any.
 *
 * @throws {Error} If the current frame (or one of its ancestors) has a different
 *   origin than the top-level page
 */
async function applyCalibration(
  this: XCUITestDriver,
  {offsetX, offsetY, pixelRatioX, pixelRatioY}: CalibrationData,
  x: number,
  y: number,
): Promise<Position> {
  const frameOffset = await getFrameChainOffset.call(this);
  if (frameOffset.crossOrigin) {
    throw new Error(
      'Cannot translate coordinates for the current frame: it (or one of its ancestor frames) has a ' +
        "different origin than the top-level page. Safari's remote debugger cannot determine a cross-origin " +
        "frame's position, which is required to compute where to tap. Switch back to the top-level frame " +
        'or a same-origin ancestor before tapping elements here.',
    );
  }
  const frameX = x + frameOffset.offsetX;
  const frameY = y + frameOffset.offsetY;

  // Calibration already measures the CSS-to-native scale, including viewport zoom.
  // Inner/outer window dimensions cannot determine whether that fitted scale applies.
  const newCoords = {
    x: offsetX + frameX * pixelRatioX,
    y: offsetY + frameY * pixelRatioY,
  };

  this.log.debug(`Converted web coords ${JSON.stringify({x, y})} into real coords ${JSON.stringify(newCoords)}`);
  return newCoords;
}

/**
 * Returns a cached web-to-native calibration transform if the webview's
 * orientation/size/scroll state hasn't changed since it was fitted,
 * otherwise transparently (re)calibrates. This is what makes calibration
 * automatic: callers never need to notice or handle staleness themselves.
 *
 * @param force - Recalibrate unconditionally, ignoring any cached entry
 */
async function getOrCreateWebviewCalibration(this: XCUITestDriver, force = false): Promise<CalibrationCacheEntry> {
  return await withoutImplicitWait(this, async () => {
    if (!force) {
      const signature = await computeViewportSignature.call(this);
      if (this._webviewCalibrationCache?.signature === signature) {
        this.log.debug(`Reusing cached web-to-native calibration for signature '${signature}'`);
        return this._webviewCalibrationCache;
      }
    }
    this.log.debug('Fitting a new web-to-native coordinates calibration');
    this._webviewCalibrationCache = await performCalibration.call(this);
    return this._webviewCalibrationCache;
  });
}

/**
 * Attempts to tap a web element by marking it with a unique, throwaway
 * `aria-label` and looking that up as a native accessibility id. WebKit
 * reflects `aria-label` into the native accessibility label, so this
 * resolves to exactly one native element with no ambiguity heuristics,
 * including icon buttons, images, and elements with duplicate visible text.
 *
 * @param atomsElement - Atoms-compatible element to tap
 * @returns True if the native tap was successful, false otherwise
 */
async function tapWebElementNatively(this: XCUITestDriver, atomsElement: AtomsElement): Promise<boolean> {
  const uuid = util.uuidV4();
  let marker: {hadAttribute: boolean; original: string | null} | null = null;
  try {
    marker = (await this.executeAtom('execute_script', [MARK_ELEMENT_FOR_NATIVE_TAP_SCRIPT, [atomsElement, uuid]])) as {
      hadAttribute: boolean;
      original: string | null;
    } | null;
    if (!marker) {
      // element is genuinely inaccessible (aria-hidden, invisible, zero-size)
      return false;
    }

    const els = await withoutImplicitWait(this, () => this.findNativeElementOrElements('accessibility id', uuid, true));
    if (els.length !== 1) {
      this.log.debug(`Expected to find exactly 1 native element with accessibility id '${uuid}', found ${els.length}`);
      return false;
    }

    const rect = (await this.proxyCommand(`/element/${util.unwrapElement(els[0])}/rect`, 'GET')) as Rect;
    await this.mobileTap(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return true;
  } catch (err) {
    // any failure should fall through and trigger the more elaborate
    // method of clicking
    this.log.warn(`Error attempting to click: ${toErrorMessage(err)}`);
    return false;
  } finally {
    if (marker) {
      try {
        await this.executeAtom('execute_script', [
          RESTORE_ELEMENT_ARIA_LABEL_SCRIPT,
          [atomsElement, marker.hadAttribute, marker.original],
        ]);
      } catch (err) {
        this.log.debug(`Failed to restore the original 'aria-label' value: ${toErrorMessage(err)}`);
      }
    }
  }
}
