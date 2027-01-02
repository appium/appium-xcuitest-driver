import {setTimeout as delay} from 'node:timers/promises';

import type {StringRecord} from '@appium/types';
import type {Simulator} from 'appium-ios-simulator';
import {createRemoteDebugger, RemoteDebugger, type RemoteDebuggerOptions} from 'appium-remote-debugger';
import {errors} from 'appium/driver.js';
import {util, timing} from 'appium/support.js';

import {IOSPerformanceLog} from '../device/log/ios-performance-log.js';
import type {SafariConsoleEntry, SafariConsoleLog} from '../device/log/safari-console-log.js';
import type {SafariNetworkLogEntry, SafariNetworkLog} from '../device/log/safari-network-log.js';
import {formatTunnelAvailabilityMessage, isTunnelAvailabilityError} from '../device/remote-xpc/index.js';
import type {XCUITestDriver} from '../driver.js';
import type {Page} from '../types.js';
import {isEmpty} from '../utils/index.js';
import {BIDI_EVENT_NAME} from './bidi/constants.js';
import {getCurrentContextName, getLogWebviewContextName} from './bidi/helpers.js';
import {assignBiDiLogListener} from './bidi/log-listener.js';
import {makeContextUpdatedEvent} from './bidi/models.js';
import {NATIVE_WIN, WEBVIEW_BASE} from './constants.js';
import type {ViewContext, FullContext, PageChangeNotification} from './types.js';

declare module '../driver.js' {
  interface XCUITestDriver {
    getContexts(...args: Parameters<typeof getContexts>): ReturnType<typeof getContexts>;
    getCurrentContext(...args: Parameters<typeof getCurrentContext>): ReturnType<typeof getCurrentContext>;
    setContext(...args: Parameters<typeof setContext>): ReturnType<typeof setContext>;
    activateRecentWebview(...args: Parameters<typeof activateRecentWebview>): ReturnType<typeof activateRecentWebview>;
    connectToRemoteDebugger(
      ...args: Parameters<typeof connectToRemoteDebugger>
    ): ReturnType<typeof connectToRemoteDebugger>;
    getContextsAndViews(...args: Parameters<typeof getContextsAndViews>): ReturnType<typeof getContextsAndViews>;
    listWebFrames(...args: Parameters<typeof listWebFrames>): ReturnType<typeof listWebFrames>;
    mobileGetContexts(...args: Parameters<typeof mobileGetContexts>): ReturnType<typeof mobileGetContexts>;
    onPageChange(...args: Parameters<typeof onPageChange>): ReturnType<typeof onPageChange>;
    getCurrentUrl(...args: Parameters<typeof getCurrentUrl>): ReturnType<typeof getCurrentUrl>;
    getNewRemoteDebugger(...args: Parameters<typeof getNewRemoteDebugger>): ReturnType<typeof getNewRemoteDebugger>;
    getRecentWebviewContextId(
      ...args: Parameters<typeof getRecentWebviewContextId>
    ): ReturnType<typeof getRecentWebviewContextId>;
    isWebContext(...args: Parameters<typeof isWebContext>): ReturnType<typeof isWebContext>;
    isWebview(...args: Parameters<typeof isWebview>): ReturnType<typeof isWebview>;
    setCurrentUrl(...args: Parameters<typeof setCurrentUrl>): ReturnType<typeof setCurrentUrl>;
    stopRemote(...args: Parameters<typeof stopRemote>): ReturnType<typeof stopRemote>;
  }
}

const DEFAULT_REMOTE_DEBUGGER_CONNECT_TIMEOUT_MS = 5000;
const DEFAULT_LIST_WEB_FRAMES_RETRIES = 20;
const SAFARI_BLANK_PAGE_GRACE_MS = 500;
const SAFARI_EXTENSION_URL = /^safari-web-extension:/i;

/**
 * Retrieves the list of available contexts and their associated views.
 *
 * @param useUrl - Whether to filter webviews by URL
 */
export async function getContextsAndViews(this: XCUITestDriver, useUrl: boolean = true): Promise<ViewContext[]> {
  this.log.debug('Retrieving contexts and views');
  const webviews = await this.listWebFrames(useUrl);
  const ctxs: ViewContext[] = [{id: NATIVE_WIN, view: {}}];
  this.contexts = [NATIVE_WIN];
  for (const view of webviews) {
    ctxs.push({id: `${WEBVIEW_BASE}${view.id}`, view});
    this.contexts.push(view.id.toString());
  }
  return ctxs;
}

/**
 * Activates the most recently available webview context.
 *
 * @throws {Error} If no webview is available or if the remote debugger cannot connect
 */
export async function activateRecentWebview(this: XCUITestDriver): Promise<void> {
  this.log.debug('Activating a recent webview');
  const timer = new timing.Timer().start();
  const contextId = await this.getRecentWebviewContextId(/.*/, /.*/);
  if (contextId) {
    this.log.info(`Picking webview '${contextId}' after ${timer.getDuration().asMilliSeconds.toFixed(0)}ms`);
    await this.setContext(contextId);
    return;
  }
  const appDict = this.remote.appDict;
  const errSuffix = `Make sure your web application is debuggable ` + `and could be inspected in Safari Web Inspector.`;
  if (isEmpty(appDict)) {
    throw new Error(
      `The remote debugger did not return any connected web applications after ` +
        `${timer.getDuration().asMilliSeconds.toFixed(0)}ms. ` +
        `${errSuffix} ` +
        `You may try to change the 'webviewConnectTimeout' capability value to ` +
        `customize the retrieval timeout.`,
    );
  }
  const errSuffix2 =
    `${errSuffix} You may try to change the 'webviewConnectRetries' ` +
    `capability value to customize the amount of pages retrieval retries.`;
  const appsWithPages = Object.values(appDict).filter(({pageArray}) => !isEmpty(pageArray));
  if (appsWithPages.length > 0) {
    throw new Error(
      `The remote debugger returned ${util.pluralize('web application', appsWithPages.length, true)} ` +
        `with pages after ${timer.getDuration().asMilliSeconds.toFixed(0)}ms, ` +
        `although none of them matched our page search criteria. ${errSuffix2}`,
    );
  } else {
    throw new Error(
      `The remote debugger returned ${util.pluralize('web application', Object.keys(appDict).length, true)}, ` +
        `but none of them had pages after ${timer.getDuration().asMilliSeconds.toFixed(0)}ms. ` +
        `${errSuffix2} Also, in rare cases the device restart or device OS upgrade may fix this ` +
        `issue if none of the above advices helps.`,
    );
  }
}

/**
 * Lists all available web frames (pages) from the remote debugger.
 *
 * @param useUrl - Whether to filter pages by the current URL
 */
export async function listWebFrames(this: XCUITestDriver, useUrl: boolean = true): Promise<Page[]> {
  const shouldFilterByUrl = useUrl && !this.isRealDevice() && !!this.getCurrentUrl();
  this.log.debug(
    `Selecting by url: ${shouldFilterByUrl}` + (shouldFilterByUrl ? ` (expected url: '${this.getCurrentUrl()}')` : ''),
  );

  if (!this._remote) {
    await this.connectToRemoteDebugger();
  }
  const doListPages = async (retries: number): Promise<Page[]> => {
    try {
      const pageArray = await this.remote.selectApp(
        shouldFilterByUrl ? this.getCurrentUrl() : undefined,
        retries,
        this.opts.ignoreAboutBlankUrl,
      );
      if (isEmpty(pageArray)) {
        // we have no web frames, but continue anyway
        this.log.debug(`No web frames found after ${util.pluralize('retry', retries, true)}`);
      }
      return pageArray;
    } catch (err: any) {
      this.log.debug(`No available web pages after ${util.pluralize('retry', retries, true)}: ${err.message}`);
      return [];
    }
  };

  const maxRetriesCount = Number.isInteger(this.opts.webviewConnectRetries)
    ? Math.max(this.opts.webviewConnectRetries as number, 1)
    : DEFAULT_LIST_WEB_FRAMES_RETRIES;
  this.log.debug(
    `About to select a web application with ${util.pluralize('retry', maxRetriesCount, true)} ` +
      `and 500ms interval between each retry. Consider customizing the value of 'webviewConnectRetries' ` +
      `capability to change the amount of retries.`,
  );
  return await doListPages(maxRetriesCount);
}

/**
 * Establishes a connection to the remote debugger and sets up event listeners.
 */
export async function connectToRemoteDebugger(this: XCUITestDriver): Promise<void> {
  this._remote = await this.getNewRemoteDebugger();

  this.remote.on(RemoteDebugger.EVENT_PAGE_CHANGE, this.onPageChange.bind(this));
  this.remote.on(RemoteDebugger.EVENT_FRAMES_DETACHED, () => {
    if (!isEmpty(this.curWebFrames)) {
      const curWebFrames = this.curWebFrames;
      this.log.debug(`Clearing ${util.pluralize('frame', curWebFrames.length, true)}: ${curWebFrames.join(', ')}`);
    }
    this.curWebFrames = [];
  });

  const timeoutMs = this.opts.webviewConnectTimeout ?? DEFAULT_REMOTE_DEBUGGER_CONNECT_TIMEOUT_MS;
  let apps: Awaited<ReturnType<typeof this.remote.connect>>;
  try {
    apps = await this.remote.connect(timeoutMs);
  } catch (err) {
    if (isTunnelAvailabilityError(err)) {
      throw new Error(formatTunnelAvailabilityMessage(err), {cause: err});
    }
    throw err;
  }
  if (isEmpty(apps)) {
    this.log.info(
      `The remote debugger did not report any active web applications within ${timeoutMs}ms timeout. ` +
        `Consider increasing the value of 'webviewConnectTimeout' capability to wait longer ` +
        `on slower devices.`,
    );
  }
}

/**
 * Retrieves the list of available contexts.
 *
 * The list includes extended context information, like URLs and page names.
 * This is different from the standard `getContexts` API, because the latter
 * only has web view names without any additional information.
 *
 * @remarks In situations where multiple web views are available at once, the
 * client code would have to connect to each of them in order to detect the
 * one which needs to be interacted with. This extra effort is not needed with
 * the information provided by this extension.
 *
 * @param waitForWebviewMs - The period to poll for available webview(s) (in ms)
 * @returns The list of available context objects along with their properties.
 */
export async function mobileGetContexts(this: XCUITestDriver, waitForWebviewMs: number = 0): Promise<FullContext[]> {
  // make sure it is a number, so the duration check works properly
  if (typeof waitForWebviewMs !== 'number') {
    waitForWebviewMs = parseInt(String(waitForWebviewMs), 10);
    if (isNaN(waitForWebviewMs)) {
      waitForWebviewMs = 0;
    }
  }

  const curOpt = this.opts.fullContextList;
  this.opts.fullContextList = true;

  const timer = new timing.Timer().start();
  try {
    let contexts: FullContext[];
    do {
      contexts = (await this.getContexts()) as FullContext[];

      if (contexts.length >= 2) {
        this.log.debug(`Found webview context after ${timer.getDuration().asMilliSeconds.toFixed(0)}ms`);
        return contexts;
      }
      this.log.debug(`No webviews found in ${timer.getDuration().asMilliSeconds.toFixed(0)}ms`);
    } while (timer.getDuration().asMilliSeconds < waitForWebviewMs);
    return contexts;
  } finally {
    // reset the option so there are no side effects
    this.opts.fullContextList = curOpt;
  }
}

function cancelSafariSelection(driver: XCUITestDriver): void {
  driver._pendingSafariPages = undefined;
  if (driver._provisionalSafariPage) {
    driver.selectingNewPage = false;
    driver._provisionalSafariPage = undefined;
  }
}

/**
 * Handles page change notifications from the remote debugger.
 *
 * Updates the current context when new pages are detected or when pages are closed.
 *
 * @param pageChangeNotification - The notification containing page array and app ID
 */
export async function onPageChange(
  this: XCUITestDriver,
  pageChangeNotification: PageChangeNotification,
): Promise<void> {
  this.log.debug(`Remote debugger notified us of a new page listing: ${JSON.stringify(pageChangeNotification)}`);
  if (this.selectingNewPage) {
    const provisional = this._provisionalSafariPage;
    if (provisional?.context.startsWith(`${pageChangeNotification.appIdKey}.`)) {
      provisional.listing = pageChangeNotification;
      provisional.checkFallback?.();
      return;
    }
    this.log.debug('We are in the middle of selecting a page, ignoring');
    return;
  }
  if (!this._remote?.isConnected) {
    this.log.debug('We have not yet connected, ignoring');
    return;
  }

  const {appIdKey, pageArray} = pageChangeNotification;

  const isSafari = this.isSafari();
  const pages = new Map<string, Page>();
  const newPages: Page[] = [];
  let fallbackId: string | null = null;
  for (const page of pageArray) {
    const id = page.id.toString();
    pages.set(id, page);
    const contextId = `${appIdKey}.${id}`;
    const known = this.contexts.includes(contextId);

    // Keep extension pages addressable by ID, even when they appear alongside a new tab.
    // They can also have isKey set after an explicit selection.
    if (isSafari && SAFARI_EXTENSION_URL.test(page.url)) {
      if (!known) {
        this.contexts.push(contextId);
      }
      continue;
    }

    // Preserve the last key page, or the first eligible page if none has a key.
    if ((!isSafari || !isRecognizedSafariBlank(page)) && (page.isKey || fallbackId === null)) {
      fallbackId = id;
    }

    if (!known || this._pendingSafariPages?.ids.has(contextId)) {
      if (isUrlIgnored(page.url, this.opts.safariIgnoreWebHostnames)) {
        this.log.info(
          `Not tracking '${page.url}' page because it is blacklisted. ` +
            `'safariIgnoreWebHostnames'=${this.opts.safariIgnoreWebHostnames}`,
        );
      } else {
        newPages.push(page);
        if (!known) {
          this.contexts.push(contextId);
        }
      }
    }
  }

  if (!util.hasValue(this.curContext)) {
    this.log.debug('We do not appear to have window set yet, ignoring');
    return;
  }
  const [curAppIdKey, curPageIdKey] = this.curContext.split('.');
  if (curAppIdKey !== appIdKey) {
    this.log.debug('Page change not referring to currently selected app, ignoring.');
    return;
  }

  const current = pages.get(curPageIdKey);
  const provisional = this._provisionalSafariPage;
  let replacement: Page | undefined;
  if (provisional && current?.url !== 'about:blank') {
    this._provisionalSafariPage = undefined;
    if (
      provisional.context === this.curContext &&
      current &&
      SAFARI_EXTENSION_URL.test(current.url) &&
      !newPages.length
    ) {
      // The URL arrived after selection. Prefer the other new tab, then the opener.
      for (const id of provisional.alternatives) {
        const page = pages.get(id);
        if (
          page &&
          !SAFARI_EXTENSION_URL.test(page.url) &&
          !isRecognizedSafariBlank(page) &&
          !isUrlIgnored(page.url, this.opts.safariIgnoreWebHostnames)
        ) {
          replacement = page;
          break;
        }
      }
    }
  }

  const pending = this._pendingSafariPages;
  this._pendingSafariPages = undefined;
  let candidates = newPages;
  if (isSafari && newPages.at(-1)?.url === 'about:blank') {
    const remaining = newPages.filter((page) => !isRecognizedSafariBlank(page));
    // An unseen Inspector name is weaker evidence. Only defer a lone blank
    // while the opener exists, without changing how we rank multiple new tabs.
    const deferSingle = current && newPages.length === 1 && newPages[0].hasUnconfirmedInspectorName === true;
    if (remaining.length === 1 && !deferSingle) {
      candidates = remaining;
    } else if (!remaining.length && !current && fallbackId) {
      // The opener closed. Use the surviving tab instead of a suspected background page.
      candidates = [];
    } else {
      // A background page may be the only new page on Safari activation.
      // Keep the current tab until a later listing resolves it or the original grace period expires.
      const deadline = pending?.deadline ?? Date.now() + SAFARI_BLANK_PAGE_GRACE_MS;
      if (!(await waitForSafariPages(this, appIdKey, newPages, deadline))) {
        return;
      }
    }
  }
  const candidate = candidates.at(-1) ?? replacement;

  let newPage: string | null = null;
  if (candidate) {
    newPage = candidate.id.toString();
    this.log.debug(`We have new pages, selecting page '${newPage}'`);
  } else if (!current) {
    this.log.debug('New page listing from remote debugger does not contain ' + 'current window; assuming it is closed');
    if (!util.hasValue(fallbackId)) {
      this.log.debug('No remaining page is eligible for automatic selection');
      this.setCurrentUrl(null);
      return;
    }

    this.log.debug(`Current window closed, selecting page '${fallbackId}'`);
    this.curContext = `${appIdKey}.${fallbackId}`;
    newPage = fallbackId;
  } else {
    // at this point, there are no new pages, and the current page still exists
    this.log.debug('New page listing is same as old, doing nothing');
  }

  // make sure that the page listing isn't indicating a redirect
  if (util.hasValue(this.curContext)) {
    const page = replacement ?? current ?? (newPage ? pages.get(newPage) : undefined);
    if (page && page.url !== this.getCurrentUrl()) {
      this.log.debug(`Redirected from '${this.getCurrentUrl()}' to '${page.url}'`);
      this.setCurrentUrl(page.url);
    }
  }

  if (util.hasValue(newPage)) {
    const oldContext = this.curContext;
    const oldWebviewContext = this._lastWebviewContext;
    cancelSafariSelection(this);
    this.selectingNewPage = true;
    this.curContext = this._lastWebviewContext = `${appIdKey}.${newPage}`;
    if (isSafari && candidate?.url === 'about:blank') {
      this._provisionalSafariPage = {
        context: this.curContext,
        alternatives:
          replacement && provisional
            ? provisional.alternatives.filter((id) => id !== newPage)
            : [
                ...candidates
                  .slice(0, -1)
                  .reverse()
                  .map(({id}) => String(id)),
                curPageIdKey,
              ],
      };
    }
    const selection = this._provisionalSafariPage;
    const stillCurrent = () => !selection || this._provisionalSafariPage === selection;
    try {
      const pageId = parseInt(newPage, 10);
      let returning = false;
      if (selection && selection.alternatives.length === 1 && !replacement && current) {
        const {attached, fallback, ready} = selectBlankPage(this, selection, appIdKey, pageId, curPageIdKey);
        if ((await Promise.race([attached, fallback])) === true) {
          // Revalidate in this turn, before replaying the latest listing synchronously.
          if (ready()) {
            returning = true;
            void observeAttachment(this, attached);
          } else {
            await attached;
          }
        }
      } else {
        await this.remote.selectPage(appIdKey, pageId);
      }
      if (!returning && stillCurrent()) {
        await notifyBiDiContextChange.bind(this)();
      }
    } catch (e: any) {
      this.log.warn(`Failed to select page: ${e.message}`);
      if (!stillCurrent()) {
        return;
      }
      this.curContext = oldContext;
      this._lastWebviewContext = oldWebviewContext;
      this.selectingNewPage = false;
      this._provisionalSafariPage = undefined;
      return;
    } finally {
      delete selection?.checkFallback;
      if (stillCurrent()) {
        this.selectingNewPage = false;
      }
    }
    if (!stillCurrent()) {
      return;
    }
    const deferred = this._provisionalSafariPage?.listing;
    if (deferred) {
      delete this._provisionalSafariPage?.listing;
      await this.onPageChange(deferred);
    }
  }
}

type SafariSelection = NonNullable<XCUITestDriver['_provisionalSafariPage']>;

// Older debuggers ignore the optional fourth argument and finish selection normally.
type SelectWithFallback = (
  app: string,
  page: number,
  skipReadyCheck: boolean,
  fallback: {pageIdKey: string; onTargetBound: (canReturn: () => boolean) => void},
) => Promise<void>;

/** Only the original opener can be selected before attachment finishes. */
function canReturnToOpener(driver: XCUITestDriver, selection: SafariSelection, app: string, opener: string): boolean {
  const pages = selection.listing?.pageArray;
  if (!pages || driver._provisionalSafariPage !== selection || driver.curContext !== selection.context) {
    return false;
  }
  let confirmed = false;
  let eligible = false;
  for (const page of pages) {
    const context = `${app}.${page.id}`;
    if (context === selection.context) {
      confirmed = SAFARI_EXTENSION_URL.test(page.url);
    } else if (String(page.id) === opener) {
      eligible =
        !SAFARI_EXTENSION_URL.test(page.url) &&
        !isRecognizedSafariBlank(page) &&
        !isUrlIgnored(page.url, driver.opts.safariIgnoreWebHostnames);
    } else if (!driver.contexts.includes(context)) {
      // Let the normal ranking logic handle a competing new tab.
      return false;
    }
  }
  return confirmed && eligible;
}

/** Stop waiting when both the URL and the target binding allow a safe return, in either order. */
function selectBlankPage(
  driver: XCUITestDriver,
  selection: SafariSelection,
  app: string,
  page: number,
  opener: string,
) {
  const remote = driver.remote;
  const select: SelectWithFallback = remote.selectPage.bind(remote);
  let bound: (() => boolean) | undefined;
  const ready = () => driver._remote === remote && bound?.() && canReturnToOpener(driver, selection, app, opener);
  const fallback = new Promise<boolean>((resolve) => {
    selection.checkFallback = () => {
      if (ready()) {
        resolve(true);
      }
    };
  });
  const attached = select(app, page, false, {
    pageIdKey: opener,
    onTargetBound(canReturn) {
      bound = canReturn;
      selection.checkFallback?.();
    },
  });
  return {attached, fallback, ready};
}

// The RPC client retains its per-page lock until initialization settles.
async function observeAttachment(driver: XCUITestDriver, attached: Promise<void>): Promise<void> {
  try {
    await attached;
  } catch (e: any) {
    driver.log.warn(`Background page attachment failed: ${e.message}`);
  }
}

function isRecognizedSafariBlank(page: Page): boolean {
  return page.url === 'about:blank' && page.matchesKnownExtensionName === true;
}

async function waitForSafariPages(
  driver: XCUITestDriver,
  appIdKey: string,
  pages: Page[],
  deadline: number,
): Promise<boolean> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    return true;
  }
  const batch = {ids: new Set(pages.map(({id}) => `${appIdKey}.${id}`)), deadline};
  driver._pendingSafariPages = batch;
  await delay(remaining);
  if (driver._pendingSafariPages !== batch) {
    return false;
  }
  driver._pendingSafariPages = undefined;
  return !!driver._remote?.isConnected;
}

/**
 * Disconnects from the remote debugger and cleans up context state.
 */
export async function stopRemote(this: XCUITestDriver): Promise<void> {
  cancelSafariSelection(this);
  if (!this._remote) {
    return;
  }

  try {
    await this.remote.disconnect();
    this.curContext = null;
    try {
      await notifyBiDiContextChange.bind(this)();
    } catch (err) {
      this.log.warn(`Failed to notify BiDi context change: ${(err as Error).message}`);
    }
  } finally {
    this.curWebFrames = [];
    this._remote = null;
  }
}

/**
 * Sets the current URL for the active webview context.
 *
 * @param url - The URL to set, or null to clear
 */
export function setCurrentUrl(this: XCUITestDriver, url: string | null): void {
  this._currentUrl = url;
}

/**
 * Gets the current URL for the active webview context.
 *
 * @returns The current URL, or undefined/null if not set
 */
export function getCurrentUrl(this: XCUITestDriver): string | undefined | null {
  return this._currentUrl;
}

/**
 * Finds the most recent webview context ID matching the given title or URL patterns.
 *
 * @param titleRegExp - Regular expression to match against page titles
 * @param urlRegExp - Regular expression to match against page URLs
 * @returns The matching context ID, or undefined if no match is found
 * @throws {errors.InvalidArgumentError} If neither regex is provided
 */
export async function getRecentWebviewContextId(
  this: XCUITestDriver,
  titleRegExp: RegExp,
  urlRegExp: RegExp,
): Promise<string | undefined> {
  if (!(titleRegExp instanceof RegExp) && !(urlRegExp instanceof RegExp)) {
    throw new errors.InvalidArgumentError('A regular expression for either web view title or url must be provided');
  }

  const currentUrl = this.getCurrentUrl();
  const contexts = (await this.getContextsAndViews(false)).filter((c) => c.view);
  // first try to match by current url
  if (currentUrl) {
    const ctx = contexts.find(({view}) => (view?.url || '') === currentUrl);
    if (ctx) {
      return ctx.id;
    }
  }
  // if not, try to match by regular expression
  return contexts.find(
    ({view}) => (view?.title && titleRegExp?.test(view.title)) || (view?.url && urlRegExp?.test(view.url)),
  )?.id;
}

/**
 * Checks if the current context is a web context (not native).
 *
 * @returns True if currently in a web context
 */
export function isWebContext(this: XCUITestDriver): boolean {
  return !!this.curContext && this.curContext !== NATIVE_WIN;
}

/**
 * Checks if the current context is a webview.
 *
 * This is an alias for {@linkcode isWebContext}.
 *
 * @returns True if currently in a webview context
 */
export function isWebview(this: XCUITestDriver): boolean {
  return this.isWebContext();
}

/**
 * Creates a new remote debugger instance configured for the current device.
 *
 * @returns A configured RemoteDebugger instance
 */
export async function getNewRemoteDebugger(this: XCUITestDriver): Promise<RemoteDebugger> {
  const isRealDevice = this.isRealDevice();
  const socketPath = isRealDevice
    ? undefined
    : ((await (this.device as Simulator).getWebInspectorSocket()) ?? undefined);

  const baseOpts: RemoteDebuggerOptions = {
    bundleId: this.opts.bundleId,
    additionalBundleIds: this.opts.additionalWebviewBundleIds as string[] | undefined,
    ignoredBundleIds: this.opts.ignoredWebviewBundleIds as string[] | undefined,
    isSafari: this.isSafari(),
    includeSafari: this.opts.includeSafariInWebviews,
    pageLoadMs: this.pageLoadMs,
    platformVersion: this.opts.platformVersion,
    emulateUserGestureForInteractionAtoms: true,
    socketPath,
    remoteDebugProxy: this.opts.remoteDebugProxy,
    garbageCollectOnExecute: util.hasValue(this.opts.safariGarbageCollect) ? !!this.opts.safariGarbageCollect : false,
    logAllCommunication: this.opts.safariLogAllCommunication,
    logAllCommunicationHexDump: this.opts.safariLogAllCommunicationHexDump,
    webInspectorMaxFrameLength: this.opts.safariWebInspectorMaxFrameLength,
    pageLoadStrategy: this.caps.pageLoadStrategy,
  };

  if (!isRealDevice) {
    return createRemoteDebugger(
      {...baseOpts, webInspectorSettings: structuredClone(this.settings.getSettings().webInspectorSettings)},
      false,
    );
  }

  if (util.hasValue(this.opts.safariWebInspectorMaxFrameLength)) {
    this.log.warn(`The 'appium:safariWebInspectorMaxFrameLength' capability has no effect on real devices`);
  }
  // The tunnel is preferred; the tier falls back to usbmux only when no tunnel is available
  const transport = await this.remoteXPCFacade.getTier();
  return createRemoteDebugger(
    {
      ...baseOpts,
      udid: this.opts.udid as string,
      transport,
      // Settings may have changed while transport discovery was pending.
      webInspectorSettings: structuredClone(this.settings.getSettings().webInspectorSettings),
    },
    true,
  );
}

/**
 * Gets the identifier of the current context.
 *
 * @returns The context identifier (e.g., 'NATIVE_APP' or 'WEBVIEW_xxx')
 */
export async function getCurrentContext(this: XCUITestDriver): Promise<string> {
  return getCurrentContextName(this);
}

/**
 * Switches to the specified context (native or webview).
 *
 * @param name - The name of context to set. Can be 'NATIVE_APP', 'WEBVIEW_xxx', or null
 * @param callback - The callback (not used, kept for compatibility)
 * @param skipReadyCheck - Whether to skip waiting for the new context to be ready
 * @throws {errors.NoSuchContextError} If the specified context does not exist
 */
export async function setContext(
  this: XCUITestDriver,
  name: string | {id: string} | null,
  callback?: any,
  skipReadyCheck: boolean = false,
): Promise<void> {
  // allow the full context list to be passed in
  const strName = String(typeof name === 'object' && name && 'id' in name ? name.id : name);

  this.log.debug(
    `Attempting to set context to '${strName || NATIVE_WIN}' from '${this.curContext ? this.curContext : NATIVE_WIN}'`,
  );

  if (
    alreadyInContext(strName, this.curContext) ||
    alreadyInContext(strName.replace(WEBVIEW_BASE, ''), this.curContext)
  ) {
    // already in the named context, no need to do anything
    cancelSafariSelection(this);
    this.log.debug(`Already in '${strName || NATIVE_WIN}' context. Doing nothing.`);
    return;
  }
  if (isNativeContext(strName)) {
    // switching into the native context
    cancelSafariSelection(this);
    this.curContext = null;
    await notifyBiDiContextChange.bind(this)();
    return;
  }

  const contextId = await resolveWebviewContextId.call(this, strName);
  cancelSafariSelection(this);
  await stopPerformanceLog.call(this);
  await selectWebviewPage.call(this, contextId, skipReadyCheck);

  // attempt to start performance logging, if requested
  if (this.opts.enablePerformanceLogging && this._remote) {
    await startPerformanceLog.call(this, contextId);
  }

  // start safari logging if the logs handlers are active
  if (name && name !== NATIVE_WIN && this.logs) {
    restartSafariLogs.call(this);
  }
}

/**
 * Gets the list of available contexts.
 *
 * The format depends on the `fullContextList` option:
 * - If enabled, returns full context objects with title, URL, and bundleId
 * - If disabled, returns simple context ID strings
 *
 * @returns Array of context IDs or full context objects
 */
export async function getContexts(this: XCUITestDriver): Promise<string[] | FullContext[]> {
  this.log.debug('Getting list of available contexts');
  const contexts = await this.getContextsAndViews(false);

  if (this.opts.fullContextList) {
    return contexts.map((context) => ({
      id: context.id.toString(),
      title: context.view?.title,
      url: context.view?.url,
      bundleId: context.view?.bundleId,
    })) as FullContext[];
  }
  return contexts.map((context) => context.id.toString());
}

/**
 * Notifies BiDi clients about context changes.
 *
 * @see https://github.com/appium/appium/issues/20741
 */
export async function notifyBiDiContextChange(this: XCUITestDriver): Promise<void> {
  const name = await this.getCurrentContext();
  this.eventEmitter.emit(BIDI_EVENT_NAME, makeContextUpdatedEvent(name));
}

/**
 * Checks if a URL is blacklisted in the 'safariIgnoreWebHostnames' capability.
 *
 * @param url - The URL to check
 * @param safariIgnoreWebHostnames - Comma-separated list of hostnames to ignore
 * @returns True if the URL should be ignored
 */
function isUrlIgnored(url: string, safariIgnoreWebHostnames?: string): boolean {
  if (!safariIgnoreWebHostnames || isEmpty(safariIgnoreWebHostnames)) {
    return false;
  }

  const ignoredHosts = safariIgnoreWebHostnames
    .split(',')
    .map((b) => b.trim())
    .filter((b) => !isEmpty(b));
  for (const ignoredHost of ignoredHosts) {
    if (ignoredHost === 'about:blank' && url === 'about:blank') {
      return true;
    } else {
      try {
        const hostname = new URL(url).hostname;
        if (hostname === ignoredHost) {
          return true;
        }
      } catch {
        // do nothing if invalid URL
      }
    }
  }
  return false;
}

/**
 * Checks if the desired context is the current one, treating `null` and `NATIVE_APP` as equal.
 *
 * @param desired - The context being switched to
 * @param current - The current context
 */
function alreadyInContext(desired: string | null, current: string | null): boolean {
  return (
    desired === current || (desired === null && current === NATIVE_WIN) || (desired === NATIVE_WIN && current === null)
  );
}

/**
 * Checks if the given context is the native one.
 *
 * @param context - The context to check
 */
function isNativeContext(context: string | null): boolean {
  return context === NATIVE_WIN || context === null;
}

/**
 * Resolves the webview context id to switch to, retrieving the contexts first if needed.
 * A bare `WEBVIEW` name resolves to the first webview, which is the second context
 * since the first one is always `NATIVE_APP`.
 *
 * @param name - The requested context name
 * @throws {errors.NoSuchContextError} If the resolved context does not exist
 */
async function resolveWebviewContextId(this: XCUITestDriver, name: string): Promise<string> {
  if (this.contexts === undefined) {
    await this.getContexts();
  }

  let contextId = name.replace(WEBVIEW_BASE, '');
  if (contextId === '') {
    contextId = (this.contexts as string[])[1];
  }
  if (!this.contexts.includes(contextId)) {
    throw new errors.NoSuchContextError();
  }
  return contextId;
}

/**
 * Stops the current performance log and detaches its listeners, so it neither keeps
 * capturing nor forwards events after a new one is created for the next webview.
 */
async function stopPerformanceLog(this: XCUITestDriver): Promise<void> {
  const performanceLog = this.logs.performance;
  if (!performanceLog?.isCapturing) {
    return;
  }
  try {
    await performanceLog.stopCapture();
  } catch (err) {
    this.log.warn(`Failed to stop the previous performance log: ${(err as Error).message}`);
  }
  performanceLog.removeAllListeners();
}

/**
 * Selects the page behind the given webview context and makes it current.
 * The context id is in the form of `appId.pageId`. The previous context is restored
 * if the page cannot be selected.
 *
 * @param contextId - The webview context id
 * @param skipReadyCheck - Whether to skip waiting for the page to be ready
 */
async function selectWebviewPage(this: XCUITestDriver, contextId: string, skipReadyCheck: boolean): Promise<void> {
  const oldContext = this.curContext;
  const oldWebviewContext = this._lastWebviewContext;
  // Assigned before selecting the page, so logs emitted while it is being selected get its context
  this.curContext = this.curWindowHandle = this._lastWebviewContext = contextId;

  const [appIdKey, pageIdKey] = contextId.split('.').map((id) => parseInt(id, 10));
  try {
    this.selectingNewPage = true;
    await this.remote.selectPage(appIdKey, pageIdKey, skipReadyCheck);
    await notifyBiDiContextChange.bind(this)();
  } catch (err) {
    this.curContext = this.curWindowHandle = oldContext;
    this._lastWebviewContext = oldWebviewContext;
    throw err;
  } finally {
    this.selectingNewPage = false;
  }
}

/**
 * Creates a performance log for the given webview context and starts capturing.
 *
 * @param context - The webview context id
 */
async function startPerformanceLog(this: XCUITestDriver, context: string): Promise<void> {
  this.log.debug(`Starting performance log on '${context}'`);
  this.logs.performance = assignBiDiLogListener(
    this,
    new IOSPerformanceLog({
      remoteDebugger: this.remote,
      log: this.log,
    }),
    {
      type: 'performance',
      context: () => getLogWebviewContextName(this),
    },
  )[0];
  await this.logs.performance?.startCapture();
}

/**
 * Re-registers the Safari console and network listeners on the remote debugger,
 * stopping the previous ones first so each event is recorded once.
 */
function restartSafariLogs(this: XCUITestDriver): void {
  const {safariConsole, safariNetwork} = this.logs;
  if (safariConsole) {
    const consoleLog = safariConsole as SafariConsoleLog;
    const eventListener = (error?: Error, event?: StringRecord) =>
      consoleLog.onConsoleLogEvent(error, event as unknown as SafariConsoleEntry);
    this.remote.stopConsole();
    this.remote.startConsole(eventListener);
  }
  if (safariNetwork) {
    const networkLog = safariNetwork as SafariNetworkLog;
    const eventListener = (error?: Error, event?: StringRecord, method?: string) =>
      networkLog.onNetworkEvent(error, event as unknown as SafariNetworkLogEntry, method);
    this.remote.stopNetwork();
    this.remote.startNetwork(eventListener);
  }
}
