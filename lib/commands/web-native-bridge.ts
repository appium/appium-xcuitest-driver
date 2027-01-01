import type {Element, Position, Rect, Size} from '@appium/types';
import {errors, isErrorType} from 'appium/driver.js';
import {util} from 'appium/support.js';
import {retryInterval} from 'asyncbox';

import {SAFARI_BUNDLE_ID} from '../device/safari-preferences.js';
import type {XCUITestDriver} from '../driver.js';
import {
  type FrameChainOffset,
  injectCalibrationOverlay,
  readCalibrationTaps,
  readFrameChainOffset,
  readViewportState,
  removeCalibrationOverlay,
} from '../page-scripts/calibration.js';
import {markElementForNativeTap, restoreElementAriaLabel} from '../page-scripts/element.js';
import {toFunctionBody, toProgram} from '../page-scripts/serialize.js';
import type {CalibrationCacheEntry, CalibrationData, CalibrationSample, ViewportState} from '../types.js';
import {isEmpty, toErrorMessage, withoutImplicitWait} from '../utils/index.js';
import {requireWebContext} from './helpers/guards.js';
import {findSafariWindow, readSafariRect, readSafariGeometry, sameRect} from './helpers/safari-window.js';
import type {AtomsElement, WebPoint, WebPointBatch} from './types.js';

declare module '../driver.js' {
  interface XCUITestDriver {
    clickWebCoords(...args: Parameters<typeof clickWebCoords>): ReturnType<typeof clickWebCoords>;
    nativeWebTap(...args: Parameters<typeof nativeWebTap>): ReturnType<typeof nativeWebTap>;
    translateWebCoords(...args: Parameters<typeof translateWebCoords>): ReturnType<typeof translateWebCoords>;
    translateMeasuredWebCoords(
      ...args: Parameters<typeof translateMeasuredWebCoords>
    ): ReturnType<typeof translateMeasuredWebCoords>;
    translateMeasuredWebPoints(
      ...args: Parameters<typeof translateMeasuredWebPoints>
    ): ReturnType<typeof translateMeasuredWebPoints>;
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

  const [point] = await translateMeasuredWebPoints.call(this, [{x, y}]);
  return point;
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
  const [point] = await this.translateMeasuredWebPoints(async () => [await measure()]);
  return point;
}

/** Translate a set of points against the same viewport, retrying the whole measurement if it changes. */
export async function translateMeasuredWebPoints(this: XCUITestDriver, measure: WebPointBatch): Promise<Position[]> {
  const checkContext = watchSafariContext(this);
  // Fixed coordinates have no intervening DOM measurement to revalidate.
  if (Array.isArray(measure)) {
    const {data} = await getOrCreateWebviewCalibration.call(this, checkContext);
    const frameOffset = await getFrameChainOffset.call(this);
    checkContext();
    return measure.map((point) => applyCalibration(data, frameOffset, point));
  }

  // Calibrate first, as calibration can change the viewport; re-measure if it moves again.
  for (let attempt = 1; attempt <= MAX_MEASURE_ATTEMPTS; attempt++) {
    // The cached transform is only a candidate until both the web and native
    // geometry have been checked after measuring the entire batch.
    const entry = await getOrCreateWebviewCalibration.call(this, checkContext, 'deferNativeCheck');
    checkContext();
    const points = await measure();
    checkContext();
    const frameOffset = await getFrameChainOffset.call(this);
    const stable = await withoutImplicitWait(
      this,
      async () =>
        (await computeViewportSignature.call(this)) === entry.signature && (await matchesNativeRect.call(this, entry)),
    );
    checkContext();
    if (stable) {
      return points.map((point) => applyCalibration(entry.data, frameOffset, point));
    }
    if (this._webviewCalibrationCache === entry) {
      this._webviewCalibrationCache = null;
    }
    this.log.debug(`The viewport changed while measuring the element (attempt ${attempt}/${MAX_MEASURE_ATTEMPTS})`);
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

  const {data: result} = await getOrCreateWebviewCalibration.call(this, watchSafariContext(this), 'force');
  return {
    ...result,
    offsetX: Math.round(result.offsetX),
    offsetY: Math.round(result.offsetY),
  };
}

// ---- private helpers ----

type WebviewGeometry = Pick<CalibrationCacheEntry, 'rect' | 'webviewId'>;

/**
 * Safari can expose several nested XCUIElementTypeWebView nodes for a single
 * page. Require all the other matches to be inside the first one. Matching
 * rectangles alone cannot distinguish stacked or side-by-side windows.
 */
async function findSafariRoot(this: XCUITestDriver): Promise<Element | undefined> {
  try {
    const [root, ...others] = await this.findNativeElementOrElements('class name', 'XCUIElementTypeWebView', true);
    if (!root || !others.length) {
      return root;
    }
    const nested = await this.findNativeElementOrElements('class name', 'XCUIElementTypeWebView', true, root);
    const ids = new Set(nested.map((el) => util.unwrapElement(el)));
    if (others.every((el) => ids.has(util.unwrapElement(el)))) {
      return root;
    }
  } catch (err) {
    this.log.debug(`Could not identify a single Safari WebView: ${toErrorMessage(err)}`);
  }
}

function canReuseSafariRoot(this: XCUITestDriver): boolean {
  return (
    this.isSafari() &&
    !!this.curContext &&
    this.opts.useNativeCachingStrategy !== false &&
    !util.hasValue(this.settings.getSettings().currentDisplayId)
  );
}

/**
 * Never cache the geometry itself. Null requests the original single lookup,
 * including for calibration anchors and ambiguous webviews. Only probe once
 * per calibration or after the reference was invalidated.
 */
async function findWebviewGeometry(this: XCUITestDriver, cachedId?: string | null): Promise<WebviewGeometry> {
  const canReuse = cachedId !== null && canReuseSafariRoot.call(this);
  const readRect = (id: string) => readSafariRect(this, id);
  if (canReuse && cachedId) {
    try {
      return {rect: await readRect(cachedId), webviewId: cachedId};
    } catch (err) {
      if (!isErrorType(err, errors.StaleElementReferenceError) && !isErrorType(err, errors.NoSuchElementError)) {
        throw err;
      }
      this.log.debug('The cached Safari WebView is no longer available. Looking it up again.');
    }
  }
  const root = canReuse ? await findSafariRoot.call(this) : undefined;
  if (root) {
    const webviewId = util.unwrapElement(root);
    return {rect: await readRect(webviewId), webviewId};
  }
  let webview: Element | undefined;
  try {
    webview = await this.findNativeElementOrElements('class name', 'XCUIElementTypeWebView', false);
  } catch {}
  if (!webview) {
    throw new Error('No WebView found. Unable to calibrate web coordinates for native web tap.');
  }
  const rect = await this.proxyCommand<undefined, Rect>(`/element/${util.unwrapElement(webview)}/rect`, 'GET');
  return {rect, webviewId: null};
}

/** A page may change during a DOM read, frame lookup, WDA request or calibration. */
function watchSafariContext(driver: XCUITestDriver): () => void {
  if (driver.cachedWdaStatus?.device !== 'ipad' || !driver.isSafari() || !driver.isRealDevice()) {
    return () => {};
  }
  const {curContext, _webContextGeneration: generation} = driver;
  return () => {
    if (
      !curContext ||
      driver.selectingNewPage ||
      driver.curContext !== curContext ||
      driver._webContextGeneration !== generation
    ) {
      throw new Error('Safari context changed while translating web coordinates. Retry on the visible tab.');
    }
  };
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
async function computeViewportSignature(
  this: XCUITestDriver,
  requireVisible = !!this._webviewCalibrationCache?.safariWindow,
): Promise<string> {
  const state = await this.waitForAtom(
    this.remote.execute<ReturnType<typeof readViewportState>>(toProgram(readViewportState)),
  );
  // Selecting a debugger context does not bring its Safari tab to the foreground.
  if (requireVisible && state.visibilityState !== 'visible') {
    throw new Error('The selected Safari tab is not visible. Bring it to the foreground and retry.');
  }
  const orientation: ViewportState['orientation'] = state.innerHeight >= state.innerWidth ? 'PORTRAIT' : 'LANDSCAPE';
  const {currentDisplayId} = this.settings.getSettings();
  return `${this.curContext ?? ''}::${viewportSignature({...state, orientation})}::${currentDisplayId ?? 'default'}`;
}

// Equal CSS viewports can occupy different positions in native windows.
async function matchesNativeRect(this: XCUITestDriver, entry: CalibrationCacheEntry): Promise<boolean> {
  const {rect, webviewId: previousId, safariWindow} = entry;
  if (safariWindow) {
    if (!previousId || safariWindow.context !== this.curContext || !canReuseSafariRoot.call(this)) {
      return false;
    }
    try {
      const live = await readSafariGeometry(this, previousId, safariWindow.id);
      return (
        sameRect(live.rect, rect) && live.card.name === safariWindow.name && sameRect(live.card.rect, safariWindow.rect)
      );
    } catch (err) {
      if (this._webviewCalibrationCache === entry) {
        this._webviewCalibrationCache = null;
      }
      if (isErrorType(err, errors.StaleElementReferenceError) || isErrorType(err, errors.NoSuchElementError)) {
        return false;
      }
      throw err;
    }
  }
  const {rect: current, webviewId} = await findWebviewGeometry.call(this, previousId);
  if (previousId && previousId !== webviewId) {
    if (this._webviewCalibrationCache === entry) {
      this._webviewCalibrationCache = null;
    }
    return false;
  }
  entry.webviewId = webviewId;
  return sameRect(current, rect);
}

// A native session can select Safari via includeSafariInWebviews. Context IDs
// use "appId.pageId", while Web Inspector keys its applications by "PID:appId".
function isSafariContext(this: XCUITestDriver): boolean {
  const appId = this.curContext?.split('.')[0];
  const apps = this.remote.appDict;
  const app = apps[`PID:${appId}`];
  const owner = app?.isProxy && app.hostId ? apps[app.hostId] : app;
  return owner?.bundleId ? owner.bundleId === SAFARI_BUNDLE_ID : this.isSafari();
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
async function performCalibration(this: XCUITestDriver, checkContext: () => void): Promise<CalibrationCacheEntry> {
  const context = this.curContext;
  const frames = [...this.curWebFrames];
  let entry: CalibrationCacheEntry | undefined;
  let retryShift = 0;
  await retryInterval(CALIBRATION_RETRIES, CALIBRATION_RETRY_INTERVAL_MS, async () => {
    checkContext();
    const checkWindow =
      this.isSafari() &&
      this.isRealDevice() &&
      this.cachedWdaStatus?.device === 'ipad' &&
      this._supportsElementAttributes !== false;
    const anchor = await findWebviewGeometry.call(this, checkWindow ? undefined : null);
    const safariWindow = anchor.webviewId
      ? await findSafariWindow(this, anchor.rect, () =>
          this.waitForAtom(this.remote.execute<Size>('({width: window.screen.width, height: window.screen.height})')),
        )
      : undefined;
    // Keep keyboard and WebView coordinates in the same local space until dispatch.
    const local = await getCalibrationAnchor.call(this, anchor.rect, retryShift);
    const position = {x: local.x + (safariWindow?.rect.x ?? 0), y: local.y + (safariWindow?.rect.y ?? 0)};

    const initialSignature = safariWindow ? await computeViewportSignature.call(this, true) : undefined;
    checkContext();
    await this.waitForAtom(this.remote.execute(toProgram(injectCalibrationOverlay)));
    try {
      const samples = await collectCalibrationSamples.call(this, position, checkContext);
      const data = fitAffineTransform(samples);
      checkContext();
      const signature = await computeViewportSignature.call(this, !!safariWindow);
      if (safariWindow) {
        if (!context || signature !== initialSignature) {
          throw new Error('Safari viewport changed during calibration');
        }
        const candidate = {signature, data, ...anchor, safariWindow: {...safariWindow, context}};
        if (!(await matchesNativeRect.call(this, candidate))) {
          throw new Error('Safari window changed during calibration');
        }
        entry = candidate;
      } else {
        const geometry = await findWebviewGeometry.call(this, anchor.webviewId ?? undefined);
        entry = {signature, data, ...geometry};
      }
    } catch (err) {
      if (err instanceof MissedCalibrationTap && local.maxShift > 0 && isSafariContext.call(this)) {
        retryShift = nextCalibrationShift(local.shift, local.maxShift, err.index);
      }
      throw err;
    } finally {
      try {
        await this.waitForAtom(this.remote.execute(toProgram(removeCalibrationOverlay)));
      } catch (err) {
        // Don't let a cleanup hiccup mask a real error from the try block
        // above, or abort the retry loop on its own; the overlay-inject
        // script tears down and rebuilds from scratch regardless, so a
        // failed removal here doesn't corrupt the next attempt.
        this.log.debug(`Failed to remove the calibration overlay: ${toErrorMessage(err)}`);
      }
      await restoreCalibrationFrames.call(this, context, frames);
    }
  });
  return entry as CalibrationCacheEntry;
}

async function getCalibrationAnchor(this: XCUITestDriver, rect: Rect, retryShift: number) {
  const preferredY = await getCalibrationAnchorY.call(this, rect);
  const aboveKeyboard = preferredY < rect.y + rect.height / 2;
  // Limit upward movement to avoid probing near the top browser controls.
  const maxShift =
    aboveKeyboard && rect.width > rect.height ? Math.max(0, (preferredY - rect.y) / 2 - CALIBRATION_TAP_DELTA_PX) : 0;
  const shift = Math.min(retryShift, maxShift);
  return {x: rect.x + rect.width / 2, y: preferredY - shift, shift, maxShift};
}

function nextCalibrationShift(shift: number, maxShift: number, missedIndex: number): number {
  // Once the highest pair also misses, try the original anchor again in case
  // the keyboard or rotation animation has settled.
  if (shift >= maxShift) {
    return 0;
  }
  // If the upper tap worked, reuse it as the lower tap. Otherwise move both above it.
  const spacing = 2 * CALIBRATION_TAP_DELTA_PX;
  return Math.min(maxShift, shift + (missedIndex === 0 ? 2 * spacing : spacing));
}

class MissedCalibrationTap extends Error {
  constructor(readonly index: number) {
    super('The calibration overlay has not observed this tap yet');
  }
}

async function collectCalibrationSamples(
  this: XCUITestDriver,
  anchor: Position,
  checkContext: () => void,
): Promise<CalibrationSample[]> {
  const samples: CalibrationSample[] = [];
  for (const [i, sign] of [-1, 1].entries()) {
    const nativeX = anchor.x + sign * CALIBRATION_TAP_DELTA_PX;
    const nativeY = anchor.y + sign * CALIBRATION_TAP_DELTA_PX;
    checkContext();
    await this.mobileTap(nativeX, nativeY);
    // Correlate by index rather than trusting "the last entry in the
    // array" to be this tap's: WDA's tap response can resolve before the
    // webview's own click handler has run and recorded it.
    const expectedCount = i + 1;
    const taps = (await retryInterval(
      CALIBRATION_TAP_READBACK_RETRIES,
      CALIBRATION_TAP_READBACK_INTERVAL_MS,
      async () => {
        const result = await this.waitForAtom(this.remote.execute<Position[]>(toProgram(readCalibrationTaps)));
        if (!Array.isArray(result) || result.length < expectedCount) {
          throw new MissedCalibrationTap(i);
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
  return samples;
}

async function restoreCalibrationFrames(this: XCUITestDriver, context: string | null, frames: string[]): Promise<void> {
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

/**
 * Offset of the current frame's viewport origin from the top-level page's,
 * for converting a frame-relative coordinate into the top-level-relative
 * space {@linkcode performCalibration} fits against.
 */
async function getFrameChainOffset(this: XCUITestDriver): Promise<FrameChainOffset> {
  if (isEmpty(this.curWebFrames)) {
    return {crossOrigin: false, offsetX: 0, offsetY: 0};
  }
  return await this.execute<FrameChainOffset>(toFunctionBody(readFrameChainOffset));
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
export function applyCalibration(
  {offsetX, offsetY, pixelRatioX, pixelRatioY}: CalibrationData,
  frameOffset: FrameChainOffset,
  {x, y, relative}: WebPoint,
): Position {
  if (frameOffset.crossOrigin) {
    throw new Error(
      'Cannot translate coordinates for the current frame: it (or one of its ancestor frames) has a ' +
        "different origin than the top-level page. Safari's remote debugger cannot determine a cross-origin " +
        "frame's position, which is required to compute where to tap. Switch back to the top-level frame " +
        'or a same-origin ancestor before tapping elements here.',
    );
  }
  // WDA adds a pointer displacement to an already translated position.
  if (relative) {
    return {x: x * pixelRatioX, y: y * pixelRatioY};
  }
  const frameX = x + frameOffset.offsetX;
  const frameY = y + frameOffset.offsetY;

  // Calibration already measures the CSS-to-native scale, including viewport zoom.
  // Inner/outer window dimensions cannot determine whether that fitted scale applies.
  return {
    x: offsetX + frameX * pixelRatioX,
    y: offsetY + frameY * pixelRatioY,
  };
}

/**
 * Returns a cached web-to-native calibration transform if the webview's
 * orientation/size/scroll state hasn't changed since it was fitted,
 * otherwise transparently (re)calibrates. This is what makes calibration
 * automatic: callers never need to notice or handle staleness themselves.
 *
 * @param mode - Defer native validation only for batches that recheck after DOM measurement.
 */
async function getOrCreateWebviewCalibration(
  this: XCUITestDriver,
  checkContext: () => void,
  mode: 'validate' | 'deferNativeCheck' | 'force' = 'validate',
): Promise<CalibrationCacheEntry> {
  checkContext();
  return await withoutImplicitWait(this, async () => {
    if (mode !== 'force') {
      const signature = await computeViewportSignature.call(this);
      checkContext();
      const entry = this._webviewCalibrationCache;
      if (
        entry?.signature === signature &&
        (mode === 'deferNativeCheck' || (await matchesNativeRect.call(this, entry)))
      ) {
        checkContext();
        this.log.debug(`Found cached web-to-native calibration for signature '${signature}'`);
        return entry;
      }
    }
    this.log.debug('Fitting a new web-to-native coordinates calibration');
    checkContext();
    const entry = await performCalibration.call(this, checkContext);
    checkContext();
    this._webviewCalibrationCache = entry;
    return entry;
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
    marker = (await this.executeAtom('execute_script', [
      toFunctionBody(markElementForNativeTap),
      [atomsElement, uuid],
    ])) as ReturnType<typeof markElementForNativeTap>;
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
          toFunctionBody(restoreElementAriaLabel),
          [atomsElement, marker.hadAttribute, marker.original],
        ]);
      } catch (err) {
        this.log.debug(`Failed to restore the original 'aria-label' value: ${toErrorMessage(err)}`);
      }
    }
  }
}
