import type {ActionSequence, AppiumLogger, Cookie, Element, Position, Rect, Size, StringRecord} from '@appium/types';
import type {AtomName, RemoteDebugger} from 'appium-remote-debugger';
import {errors} from 'appium/driver.js';
import {util} from 'appium/support.js';
import {waitForCondition} from 'asyncbox';

import {NATIVE_WIN} from '../commands/constants.js';
import {performActionsViaWDA} from '../commands/helpers/actions.js';
import type {AllowedHttpMethod, AtomsElement, ViewContext} from '../commands/types.js';
import type {XCUITestDriverOpts} from '../desired-caps.js';
import {
  createJSCookie,
  getScriptTimeoutMs,
  hasElementId,
  hasWebElementId,
  isConditionUnmetError,
  isEmpty,
  prepareInputValue,
  toErrorMessage,
} from '../utils/index.js';
import type {WebExecutionBackend} from './types.js';

/** The part of the driver that the atoms backend uses. */
export interface AtomsDriver {
  readonly log: AppiumLogger;
  readonly opts: Pick<XCUITestDriverOpts, 'webviewAtomWaitTimeout' | 'sendKeyStrategy'>;
  readonly remote: RemoteDebugger;
  readonly settings: {getSettings(): StringRecord};
  readonly scriptTimeoutMs: number | null;
  readonly curContext: string | null;
  curWebFrames: string[];
  executeAtom<T = any>(
    atom: AtomName,
    args: unknown[],
    alwaysDefaultFrame?: boolean,
    opts?: {isUserScript?: boolean},
  ): Promise<T>;
  getAtomsElement<S extends string = string>(elOrId: S | Element<S>): AtomsElement<S>;
  convertElementsForAtoms(args?: readonly unknown[]): unknown[];
  waitForAtom<T = unknown>(promise: Promise<T>): Promise<T>;
  setValueWithWebAtom(atomsElement: AtomsElement<string>, value: string | string[] | number): Promise<void>;
  findWebElementOrElements(
    strategy: string,
    selector: string,
    many: true,
    ctx?: Element | string | null,
  ): Promise<Element[]>;
  findWebElementOrElements(
    strategy: string,
    selector: string,
    many?: false,
    ctx?: Element | string | null,
  ): Promise<Element>;
  nativeWebTap(el: Element | string): Promise<void>;
  translateWebCoords(x: number, y: number): Promise<Position>;
  mobileWebNav(navType: string): Promise<void>;
  checkForAlert(): Promise<boolean>;
  getContextsAndViews(useUrl?: boolean): Promise<ViewContext[]>;
  setContext(name: string | {id: string} | null, callback?: any, skipReadyCheck?: boolean): Promise<void>;
  proxyCommand<TReq = any, TRes = unknown>(url: string, method: AllowedHttpMethod, body?: TReq): Promise<TRes>;
}

const CLOSE_WINDOW_TIMEOUT_MS = 5000;
const CLOSE_WINDOW_INTERVAL_MS = 100;
const MAX_ORIGIN_CHECKS = 2;
const FOCUS_TIMEOUT_MS = 1000;
const FOCUS_INTERVAL_MS = 100;
// A longer press can select text or open a menu instead of a tap
const LONG_PRESS_MS = 500;

// WebKit's wording for a cross-origin frame access failure.
const CROSS_ORIGIN_FRAME_ERROR_PATTERN = /cross-origin frame|blocked a frame with origin/i;

// Calculates the W3C "in-view center point" of arguments[0] - its getBoundingClientRect(),
// clipped to the current viewport - returning null when the clipped rectangle is empty (the
// element is entirely out of view). Deliberately reads via getBoundingClientRect() rather than
// the get_top_left_coordinates/get_size atoms, which scroll the element into view as a side
// effect: all origins of one WDA request are resolved before it is sent, so a lookup that scrolls
// could shift the page and invalidate coordinates already resolved for an earlier origin in it.
const IN_VIEW_CENTER_POINT_SCRIPT = `
  var el = arguments[0];
  var rect = el.getBoundingClientRect();
  var vv = window.visualViewport;
  // Not offsetLeft and offsetTop: when the keyboard moves the page, iOS already includes them in the rect.
  var left = vv ? vv.pageLeft - window.scrollX : 0;
  var top = vv ? vv.pageTop - window.scrollY : 0;
  var right = left + (vv ? vv.width : document.documentElement.clientWidth);
  var bottom = top + (vv ? vv.height : document.documentElement.clientHeight);
  var x0 = Math.max(left, Math.min(rect.left, rect.left + rect.width));
  var x1 = Math.min(right, Math.max(rect.left, rect.left + rect.width));
  var y0 = Math.max(top, Math.min(rect.top, rect.top + rect.height));
  var y1 = Math.min(bottom, Math.max(rect.top, rect.top + rect.height));
  if (x0 >= x1 || y0 >= y1) {
    return null;
  }
  return {x: (x0 + x1) / 2, y: (y0 + y1) / 2, left: left, top: top, right: right, bottom: bottom};
`;

// Window-scoped name of the note about the text field that the next tap must focus.
const TAPPED_FIELD_MARKER = '__appiumTappedField';

// Returns false, and makes no note, if arguments[0] takes no text or the tap is outside of it.
const NOTE_TAPPED_FIELD_SCRIPT = `
  var el = arguments[0];
  var rect = el.getBoundingClientRect();
  var field = (el.localName === 'label' && el.control) || el;
  // Inside editable content only its host gets the focus. A text control in it has its own.
  while (!('readOnly' in field) && field.parentElement && field.parentElement.isContentEditable) {
    field = field.parentElement;
  }
  // The body is the active element also when nothing has the focus.
  if (!field.matches(':read-write') || field === document.body || field === document.documentElement ||
      Math.abs(arguments[1]) > rect.width / 2 || Math.abs(arguments[2]) > rect.height / 2) {
    return false;
  }
  var note = {field: field, isFocused: false, onFocus: function () { note.isFocused = true; }};
  field.addEventListener('focus', note.onFocus);
  window.${TAPPED_FIELD_MARKER} = note;
  return true;
`;

// A page can move the focus on, replace the field or load another page after the tap: that is not a failure.
const CHECK_TAPPED_FIELD_SCRIPT = `
  var note = window.${TAPPED_FIELD_MARKER};
  var isReached = !note || note.isFocused || !note.field.isConnected ||
    note.field.getRootNode().activeElement === note.field;
  if (note && (isReached || arguments[0])) {
    note.field.removeEventListener('focus', note.onFocus);
    delete window.${TAPPED_FIELD_MARKER};
  }
  return isReached;
`;

/**
 * Routes web-execution commands through the driver's existing Selenium-atoms machinery
 * (`executeAtom`, `getAtomsElement`, `convertElementsForAtoms`, the remote
 * debugger's own `Page`/`Runtime`-domain calls, etc.). This is today's atoms-based behavior,
 * made explicit and swappable - none of the underlying atoms logic itself moves or changes.
 *
 * A handful of interface methods have no atoms equivalent at all (window sizing, parent frame
 * navigation, real W3C Actions) - those throw {@linkcode errors.NotImplementedError}, same as
 * if the command didn't exist prior to this backend/interface split.
 */
export class AtomsBackend implements WebExecutionBackend {
  private readonly driver: AtomsDriver;

  constructor(driver: AtomsDriver) {
    this.driver = driver;
  }

  async findElement(strategy: string, selector: string, ctx?: Element | string | null): Promise<Element> {
    return await this.driver.findWebElementOrElements(strategy, selector, false, ctx);
  }

  async findElements(strategy: string, selector: string, ctx?: Element | string | null): Promise<Element[]> {
    return await this.driver.findWebElementOrElements(strategy, selector, true, ctx);
  }

  async click(elementId: string): Promise<void> {
    const {nativeWebTap, nativeWebTapStrict} = this.driver.settings.getSettings();
    if (nativeWebTap || nativeWebTapStrict) {
      // atoms-based clicks don't always work in safari 7
      this.driver.log.debug('Using native web tap');
      await this.driver.nativeWebTap(elementId);
      return;
    }
    const atomsElement = this.driver.getAtomsElement(elementId);
    // clicking can cause an alert to pop up and freeze the event loop, meaning the click atom
    // itself never returns. we have alert handling in `waitForAtom` but with click, we create
    // a special case where if a click results in an unexpected alert error, we just return
    // control to the client. they will encounter the error on their next command, which mirrors
    // the behaviour of selenium.
    try {
      await this.driver.executeAtom('click', [atomsElement]);
    } catch (err: any) {
      if (err.error === errors.UnexpectedAlertOpenError.error()) {
        return;
      }
      throw err;
    }
  }

  async clear(elementId: string): Promise<void> {
    await this.driver.executeAtom('clear', [this.driver.getAtomsElement(elementId)]);
  }

  async sendKeys(elementId: string, value: string | string[] | number): Promise<void> {
    const atomsElement = this.driver.getAtomsElement(elementId);
    if (this.driver.opts.sendKeyStrategy !== 'oneByOne') {
      await this.driver.setValueWithWebAtom(atomsElement, value);
      return;
    }
    for (const char of prepareInputValue(value)) {
      await this.driver.setValueWithWebAtom(atomsElement, char);
    }
  }

  async submit(elementId: string): Promise<void> {
    await this.driver.executeAtom('submit', [this.driver.getAtomsElement(elementId)]);
  }

  async getText(elementId: string): Promise<string> {
    return await this.driver.executeAtom('get_text', [this.driver.getAtomsElement(elementId)]);
  }

  async getTagName(elementId: string): Promise<string> {
    const script = 'return arguments[0].tagName.toLowerCase()';
    return await this.driver.executeAtom('execute_script', [script, [this.driver.getAtomsElement(elementId)]]);
  }

  async getAttribute(elementId: string, name: string): Promise<string | null> {
    return await this.driver.executeAtom('get_attribute_value', [this.driver.getAtomsElement(elementId), name]);
  }

  async getProperty(elementId: string, name: string): Promise<string | null> {
    return await this.driver.executeAtom('get_attribute_value', [this.driver.getAtomsElement(elementId), name]);
  }

  async getCssValue(elementId: string, propertyName: string): Promise<string> {
    return await this.driver.executeAtom('get_value_of_css_property', [
      this.driver.getAtomsElement(elementId),
      propertyName,
    ]);
  }

  async isDisplayed(elementId: string): Promise<boolean> {
    return await this.driver.executeAtom('is_displayed', [this.driver.getAtomsElement(elementId)]);
  }

  async isEnabled(elementId: string): Promise<boolean> {
    return await this.driver.executeAtom('is_enabled', [this.driver.getAtomsElement(elementId)]);
  }

  async isSelected(elementId: string): Promise<boolean> {
    return await this.driver.executeAtom('is_selected', [this.driver.getAtomsElement(elementId)]);
  }

  async getRect(elementId: string): Promise<Rect> {
    const atomsElement = this.driver.getAtomsElement(elementId);
    const {x, y} = (await this.driver.executeAtom('get_top_left_coordinates', [atomsElement])) as Position;
    const {width, height} = (await this.driver.executeAtom('get_size', [atomsElement])) as Size;
    return {x, y, width, height};
  }

  async elementScreenshot(elementId: string): Promise<string> {
    const atomsElement = this.driver.getAtomsElement(elementId);
    const {width, height} = (await this.driver.executeAtom('get_size', [atomsElement])) as Size;
    if (!width || !height) {
      throw new errors.UnableToCaptureScreen('Cannot take a screenshot of a zero-size element');
    }
    const {x, y} = (await this.driver.executeAtom('get_top_left_coordinates', [atomsElement])) as Position;
    return await this.driver.remote.captureScreenshot({
      rect: {x, y, width, height},
      captureBeyondViewport: true,
    });
  }

  async navigate(url: string): Promise<void> {
    await this.driver.remote.navToUrl(url);
  }

  async back(): Promise<void> {
    await this.driver.mobileWebNav('back');
  }

  async forward(): Promise<void> {
    await this.driver.mobileWebNav('forward');
  }

  async refresh(): Promise<void> {
    await this.driver.waitForAtom(this.driver.remote.execute('window.location.reload()'));
  }

  async getCurrentUrl(): Promise<string> {
    return await this.driver.waitForAtom(this.driver.remote.execute<string>('window.location.href'));
  }

  async getTitle(): Promise<string> {
    return await this.driver.waitForAtom(this.driver.remote.execute<string>('window.document.title'));
  }

  async getPageSource(): Promise<string> {
    const script = 'return document.documentElement.outerHTML';
    return await this.driver.executeAtom('execute_script', [script, []]);
  }

  async switchToFrame(target: number | Element | string): Promise<void> {
    try {
      let windowId: string;
      if (hasElementId(target)) {
        const atomsElement = this.driver.getAtomsElement(target);
        const value = (await this.driver.executeAtom('get_frame_window', [atomsElement])) as {WINDOW: string};
        windowId = value.WINDOW;
      } else {
        const atom: AtomName = typeof target === 'number' ? 'frame_by_index' : 'frame_by_id_or_name';
        const value = (await this.driver.executeAtom(atom, [target])) as {WINDOW?: string} | null;
        if (value?.WINDOW === undefined) {
          throw new errors.NoSuchFrameError();
        }
        windowId = value.WINDOW;
      }

      this.driver.log.debug(`Entering new web frame: '${windowId}'`);
      this.driver.curWebFrames.unshift(windowId);
      try {
        await this.driver.executeAtom('execute_script', ['return true;', []]);
      } catch (err) {
        this.driver.curWebFrames.shift();
        throw err;
      }
    } catch (err) {
      if (CROSS_ORIGIN_FRAME_ERROR_PATTERN.test(toErrorMessage(err))) {
        throw new Error(
          'Cannot switch into this frame: it (or one of its ancestor frames) has a different origin than ' +
            "the top-level page. Safari's remote debugger can only execute JavaScript inside same-origin " +
            `frames. Switch to a same-origin frame instead. Original error: ${toErrorMessage(err)}`,
          {cause: err},
        );
      }
      throw err;
    }
  }

  async switchToParentFrame(): Promise<void> {
    throw new errors.NotImplementedError();
  }

  async switchToDefaultContent(): Promise<void> {
    this.driver.curWebFrames = [];
    this.driver.log.debug('Leaving web frame and going back to default content');
  }

  async getActiveElement(): Promise<Element | null> {
    return (await this.driver.executeAtom('active_element', [])) as Element | null;
  }

  async getWindowHandle(): Promise<string> {
    return this.driver.curContext as string;
  }

  async getWindowHandles(): Promise<string[]> {
    const contexts = await this.driver.getContextsAndViews(false);
    return contexts.filter((context) => context.id !== NATIVE_WIN).map((context) => context.view?.id?.toString() ?? '');
  }

  async switchToWindow(handle: string, skipReadyCheck?: boolean): Promise<void> {
    await this.driver.setContext(handle, () => {}, skipReadyCheck);
  }

  async getWindowRect(): Promise<Rect> {
    const script =
      'return {' +
      'x: window.screenX || 0,' +
      'y: window.screenY || 0,' +
      'width: window.innerWidth,' +
      'height: window.innerHeight' +
      '}';
    return await this.driver.executeAtom('execute_script', [script]);
  }

  async setWindowRect(): Promise<void> {
    throw new errors.NotImplementedError();
  }

  async maximizeWindow(): Promise<void> {
    throw new errors.NotImplementedError();
  }

  async minimizeWindow(): Promise<void> {
    throw new errors.NotImplementedError();
  }

  async fullscreenWindow(): Promise<void> {
    throw new errors.NotImplementedError();
  }

  async closeWindow(): Promise<void> {
    // since the window will be closed and the execution context gone, return
    // first before closing. Waiting for close will happen in the finally block
    const script = `setTimeout(function () {window.open('','_self').close();}, 0); return true;`;
    const context = this.driver.curContext;
    try {
      await this.driver.executeAtom('execute_script', [script, []], true);
    } finally {
      // wait for the window to successfully change...
      try {
        await waitForCondition(() => this.driver.curContext !== context, {
          waitMs: CLOSE_WINDOW_TIMEOUT_MS,
          intervalMs: CLOSE_WINDOW_INTERVAL_MS,
        });
      } catch {
        this.driver.log.debug('Context has not yet been changed after closing window. Continuing...');
      }
    }
  }

  async getCookies(): Promise<Cookie[]> {
    // get the cookies from the remote debugger, or an empty object
    const {cookies} = await this.driver.remote.getCookies();

    // the value is URI encoded, so decode it safely
    return cookies.map((cookie: Cookie) => {
      if (!isEmpty(cookie.value)) {
        try {
          cookie.value = decodeURI(cookie.value);
        } catch (error) {
          this.driver.log.debug(`Cookie ${cookie.name} was not decoded successfully. Cookie value: ${cookie.value}`);
          this.driver.log.warn(error as Error);
          // Keep the original value
        }
      }
      return cookie;
    });
  }

  async addCookie(cookie: Cookie): Promise<void> {
    const jsCookie = createJSCookie(cookie.name, cookie.value, {
      expires: typeof cookie.expiry === 'number' ? new Date(cookie.expiry * 1000).toUTCString() : cookie.expiry,
      path: cookie.path,
      domain: cookie.domain,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
    });
    const script = `document.cookie = ${JSON.stringify(jsCookie)}`;
    await this.driver.executeAtom('execute_script', [script, []]);
  }

  async deleteCookie(name: string): Promise<void> {
    const cookies = await this.getCookies();
    const cookie = cookies.find((c) => c.name === name);
    if (!cookie) {
      this.driver.log.debug(`Cookie '${name}' not found. Ignoring.`);
      return;
    }
    await this.removeCookie(cookie);
  }

  async deleteAllCookies(): Promise<void> {
    const cookies = await this.getCookies();
    await Promise.all(cookies.map((cookie) => this.removeCookie(cookie)));
  }

  async executeScript<T = unknown>(script: string, args: unknown[] = []): Promise<T> {
    const atomsArgs = this.driver.convertElementsForAtoms(args);
    return (await this.driver.executeAtom('execute_script', [script, atomsArgs], false, {isUserScript: true})) as T;
  }

  async executeAsyncScript<T = unknown>(script: string, args: unknown[] = []): Promise<T> {
    const convertedArgs = this.driver.convertElementsForAtoms(args);
    const promise = this.driver.remote.executeAtomAsync(
      'execute_async_script',
      [script, convertedArgs, getScriptTimeoutMs(this.driver.scriptTimeoutMs, this.driver.opts.webviewAtomWaitTimeout)],
      this.driver.curWebFrames,
    );
    return (await this.driver.waitForAtom(promise)) as T;
  }

  async screenshot(coordinateSystem?: 'Viewport' | 'Page'): Promise<string> {
    return await this.driver.remote.captureScreenshot(coordinateSystem ? {coordinateSystem} : undefined);
  }

  async performActions(actions: ActionSequence[]): Promise<void> {
    // atoms have no actions implementation of their own, but WDA can still drive real touch
    // input against on-screen web content. Web element origins are resolved to native
    // coordinates first, the same way `nativeWebTap` does, since WDA has no notion of them.
    let hasNote = false;
    try {
      await performActionsViaWDA(this.driver, actions, async (phaseActions, {isKeys, areKeysNext}) => {
        if (isKeys && hasNote) {
          await this.waitForTappedFieldFocus();
          hasNote = false;
        }
        if (areKeysNext) {
          hasNote = await this.noteTappedField(phaseActions);
        }
        return await this.resolveWebElementActionOrigins(phaseActions);
      });
    } finally {
      if (hasNote) {
        await this.forgetTappedField();
      }
    }
  }

  async releaseActions(): Promise<void> {
    this.driver.log.info('On this platform, releaseActions is a no-op');
  }

  async isShowingJavaScriptDialog(): Promise<boolean> {
    return await this.driver.checkForAlert();
  }

  async getDialogMessage(): Promise<string> {
    const text = await this.driver.proxyCommand<any, string | null>('/alert/text', 'GET');
    if (text === null) {
      throw new errors.NoAlertOpenError();
    }
    return text;
  }

  async acceptDialog(): Promise<void> {
    await this.driver.proxyCommand('/alert/accept', 'POST', {});
  }

  async dismissDialog(): Promise<void> {
    await this.driver.proxyCommand('/alert/dismiss', 'POST', {});
  }

  async setDialogUserInput(userInput: string): Promise<void> {
    await this.driver.proxyCommand('/alert/text', 'POST', {value: userInput});
  }

  async getAlertButtons(): Promise<string[]> {
    return await this.driver.proxyCommand<any, string[]>('/wda/alert/buttons', 'GET');
  }

  private async removeCookie(cookie: Cookie): Promise<void> {
    const url = `http${cookie.secure ? 's' : ''}://${cookie.domain}${cookie.path}`;
    await this.driver.remote.deleteCookie(cookie.name, url);
  }

  /** Makes a note in the page if the last tap must focus a text field, and returns whether it did. */
  private async noteTappedField(actions: ActionSequence[]): Promise<boolean> {
    const move = getLastTapMove(actions);
    if (!hasWebElementId(move?.origin)) {
      return false;
    }
    const args = [this.driver.getAtomsElement(move.origin), move.x ?? 0, move.y ?? 0];
    return await this.driver.executeAtom<boolean>('execute_script', [NOTE_TAPPED_FIELD_SCRIPT, args]);
  }

  /**
   * Keys go to the element with the focus, and the on-screen keyboard can get the tap instead of the field:
   * it can come back at any time between the last look at the page and the touch.
   *
   * @throws {errors.ElementClickInterceptedError} If the tapped field does not get the focus
   */
  private async waitForTappedFieldFocus(): Promise<void> {
    try {
      await waitForCondition(
        async () => await this.driver.executeAtom<boolean>('execute_script', [CHECK_TAPPED_FIELD_SCRIPT, [false]]),
        {waitMs: FOCUS_TIMEOUT_MS, intervalMs: FOCUS_INTERVAL_MS},
      );
    } catch (err) {
      if (!isConditionUnmetError(err)) {
        throw err;
      }
      throw new errors.ElementClickInterceptedError(
        'The touch was sent, but the text field did not get the focus, so the keys after it were not sent. ' +
          'The on-screen keyboard can cover the field: scroll the field into view or hide the keyboard first',
      );
    }
  }

  private async forgetTappedField(): Promise<void> {
    try {
      await this.driver.executeAtom('execute_script', [CHECK_TAPPED_FIELD_SCRIPT, [true]]);
    } catch (err) {
      this.driver.log.debug(`Could not remove the note about the tapped field: ${toErrorMessage(err)}`);
    }
  }

  /**
   * Resolves every web element origin in a W3C action sequence (a `pointerMove` or `scroll`
   * action whose `origin` is a web element, e.g. `driver.action('pointer').move({origin: el})`)
   * into a `'viewport'`-relative native screen coordinate, so the result can be driven through
   * WDA's `/actions` endpoint via {@linkcode performActionsViaWDA}.
   *
   * An origin shaped like an element without a web element id is a native element,
   * not a web one - {@linkcode hasWebElementId} tells the two apart, since WDA understands native
   * elements just fine, such an origin is left untouched for `performActionsViaWDA` to pass through.
   *
   * @param actions - Array of action sequences, potentially containing web element origins
   * @returns A deep copy of `actions` with every web element origin replaced by native coordinates
   */
  private async resolveWebElementActionOrigins(actions: ActionSequence[]): Promise<ActionSequence[]> {
    const resolvedActions = structuredClone(actions);
    const moves = resolvedActions
      .flatMap((sequence): any[] => (sequence as any).actions ?? [])
      .filter((action) => hasWebElementId(action?.origin));
    const positions = await this.resolveMovesToNativeCoords(moves);
    for (const [index, move] of moves.entries()) {
      Object.assign(move, {origin: 'viewport', ...positions[index]});
    }
    return resolvedActions;
  }

  /**
   * Converts moves from web elements (each with its own `x`/`y` offset from the element's
   * W3C "in-view center point" - its bounding rectangle, clipped to the current viewport) into
   * native screen coordinates via `translateWebCoords`'s calibrated transform.
   *
   * Measures the elements again after the translations, because a calibration takes time and the
   * keyboard can move the page or cover an element meanwhile. If something moved, the next
   * translation can calibrate again, so that one is checked too.
   *
   * @see {@linkcode resolveWebElementActionOrigins}
   * @throws {errors.MoveTargetOutOfBoundsError} If an element is currently entirely out of view
   */
  private async resolveMovesToNativeCoords(moves: any[]): Promise<Position[]> {
    const elementIds = moves.map(({origin}) => util.unwrapElement(origin));
    let centers = await this.measureInViewCenters(elementIds);
    for (let check = 1; ; check++) {
      const positions: Position[] = [];
      for (const [index, {x, y}] of moves.entries()) {
        const center = centers[index];
        positions.push(await this.driver.translateWebCoords(center.x + (x ?? 0), center.y + (y ?? 0)));
      }
      if (check > MAX_ORIGIN_CHECKS) {
        return positions;
      }
      const newCenters = await this.measureInViewCenters(elementIds);
      if (centers.every((center, index) => isSameInViewCenter(center, newCenters[index]))) {
        return positions;
      }
      this.driver.log.debug(`An origin moved while the coordinates were translated (check ${check})`);
      centers = newCenters;
    }
  }

  /** Measures each element once, also if its id is in the list many times. */
  private async measureInViewCenters(elementIds: string[]): Promise<InViewCenter[]> {
    const centers = new Map<string, InViewCenter>();
    for (const id of new Set(elementIds)) {
      centers.set(id, await this.measureInViewCenter(this.driver.getAtomsElement(id)));
    }
    return elementIds.map((id) => centers.get(id) as InViewCenter);
  }

  private async measureInViewCenter(atomsElement: AtomsElement): Promise<InViewCenter> {
    const center = (await this.driver.executeAtom('execute_script', [
      IN_VIEW_CENTER_POINT_SCRIPT,
      [atomsElement],
    ])) as InViewCenter | null;
    if (!center) {
      throw new errors.MoveTargetOutOfBoundsError(
        'The element used as a W3C action origin is currently out of view, so its coordinates cannot be resolved',
      );
    }
    return center;
  }
}

/** Gets the move before the last tap: one finger that goes down and up in the same place. */
function getLastTapMove(actions: ActionSequence[]): any {
  const fingers = actions
    .map((source): any[] => source.actions ?? [])
    .filter((items) => items.some(({type}) => type === 'pointerDown'));
  if (fingers.length !== 1) {
    return;
  }
  const [items] = fingers;
  const downIndex = items.findLastIndex(({type}) => type === 'pointerDown');
  const upIndex = items.findIndex(({type}, index) => index > downIndex && type === 'pointerUp');
  const press = items.slice(downIndex + 1, upIndex);
  const pressMs = press.reduce((sum, {duration}) => sum + (duration ?? 0), 0);
  if (press.some(({type}) => type !== 'pause') || pressMs >= LONG_PRESS_MS) {
    return;
  }
  return items.slice(0, downIndex).findLast(({type}) => type === 'pointerMove');
}

/** Result of {@linkcode IN_VIEW_CENTER_POINT_SCRIPT}: the point and the edges of the visible area. */
type InViewCenter = Position & Record<'left' | 'top' | 'right' | 'bottom', number>;

/** Safari reports sub-pixel jitter, which does not affect taps. */
function isSameInViewCenter(a: InViewCenter, b: InViewCenter): boolean {
  return (Object.keys(a) as (keyof InViewCenter)[]).every((key) => Math.abs(a[key] - b[key]) < 1);
}
