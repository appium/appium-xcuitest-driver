import type {Element, Rect} from '@appium/types';
import {errors, isErrorType} from 'appium/driver.js';
import {util} from 'appium/support.js';

import type {SafariWindow} from '../../types.js';

interface SafariGeometryDriver {
  readonly cachedWdaStatus?: {device?: string; os?: {version?: string}} | null;
  _supportsElementAttributes?: boolean;
  _supportsMultiElementAttributes?: boolean;
  readonly log: {debug(message: string): void};
  isRealDevice(): boolean;
  proxyCommand<TReq = unknown, TRes = unknown>(path: string, method: 'GET' | 'POST', body?: TReq): Promise<TRes>;
}

const CARD_PREFIX = 'card:com.apple.mobilesafari:sceneID:';

export function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function validRect(rect?: Rect): rect is Rect {
  return (
    !!rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0
  );
}

type Attributes = {rect: Rect; name?: string; nativeAccessibilityElement?: boolean | null};

async function attributes(driver: SafariGeometryDriver, id: string, names: string[]): Promise<Attributes> {
  return await driver.proxyCommand<{attributes: string[]}, Attributes>(
    `/wda/element/${encodeURIComponent(id)}/attributes`,
    'POST',
    {attributes: names},
  );
}

/** Only called for a uniquely identified Safari root. Never cache its geometry across requests. */
export async function readSafariRect(driver: SafariGeometryDriver, id: string): Promise<Rect> {
  if (
    driver.isRealDevice() &&
    ['iphone', 'ipad'].includes(driver.cachedWdaStatus?.device ?? '') &&
    driver._supportsElementAttributes !== false
  ) {
    try {
      const result = await attributes(driver, id, ['rect']);
      if (validRect(result?.rect)) {
        driver._supportsElementAttributes = true;
        return result.rect;
      }
      driver.log.debug('WDA returned no usable WebView rect. Using the individual rect endpoint.');
    } catch (err) {
      if (!isErrorType(err, errors.UnknownCommandError) && !isErrorType(err, errors.UnknownMethodError)) {
        throw err;
      }
      driver._supportsElementAttributes = false;
      driver.log.debug('WDA does not support batched element attributes. Using individual rect requests.');
    }
  }
  return await driver.proxyCommand<undefined, Rect>(`/element/${id}/rect`, 'GET');
}

/** Capture only the ID while SpringBoard is the active application. Restore the user's actual WDA setting. */
async function findCard(driver: SafariGeometryDriver): Promise<string> {
  const {defaultActiveApplication} = await driver.proxyCommand<undefined, {defaultActiveApplication: string}>(
    '/appium/settings',
    'GET',
  );
  if (!defaultActiveApplication) {
    throw new Error('Cannot determine the current WDA application for Safari calibration');
  }
  const select = async (app: string) =>
    await driver.proxyCommand('/appium/settings', 'POST', {settings: {defaultActiveApplication: app}});
  try {
    await select('com.apple.springboard');
    const cards = await driver.proxyCommand<unknown, Element[]>('/elements', 'POST', {
      using: 'predicate string',
      value: `type == "XCUIElementTypeOther" AND name BEGINSWITH "${CARD_PREFIX}"`,
    });
    if (cards.length !== 1) {
      throw new Error(`Cannot safely calibrate Safari with ${cards.length} matching SpringBoard windows`);
    }
    return util.unwrapElement(cards[0]);
  } finally {
    await select(defaultActiveApplication);
  }
}

const CARD_ATTRIBUTES = ['rect', 'name', 'nativeAccessibilityElement'];

function parseSafariWindow(id: string, values?: Attributes): SafariWindow {
  const {name, rect, nativeAccessibilityElement} = values ?? {};
  if (
    typeof name !== 'string' ||
    !name.startsWith(CARD_PREFIX) ||
    name.length === CARD_PREFIX.length ||
    !validRect(rect) ||
    nativeAccessibilityElement !== false
  ) {
    throw new Error('Cannot confirm the active Safari window. Bring Safari to the foreground and retry.');
  }
  return {id, name, rect};
}

/** One HTTP round trip once both identities are known. WDA snapshots the elements sequentially. */
export async function readSafariGeometry(driver: SafariGeometryDriver, webviewId: string, cardId: string) {
  if (webviewId === cardId) {
    throw new Error('Expected distinct Safari WebView and window IDs');
  }
  if (driver._supportsMultiElementAttributes !== false) {
    try {
      const elements = [
        {id: webviewId, attributes: ['rect']},
        {id: cardId, attributes: CARD_ATTRIBUTES},
      ];
      const result = await driver.proxyCommand<{elements: typeof elements}, Record<string, Attributes>>(
        '/wda/elements/attributes',
        'POST',
        {elements},
      );
      const rect = result?.[webviewId]?.rect;
      if (!validRect(rect)) {
        throw new Error('Cannot confirm the Safari WebView rect');
      }
      const card = parseSafariWindow(cardId, result[cardId]);
      driver._supportsMultiElementAttributes = true;
      return {rect, card};
    } catch (err) {
      if (!isErrorType(err, errors.UnknownCommandError) && !isErrorType(err, errors.UnknownMethodError)) {
        throw err;
      }
      driver._supportsMultiElementAttributes = false;
      driver.log.debug('WDA does not support multi-element attributes. Checking each element separately.');
    }
  }
  const rect = await readSafariRect(driver, webviewId);
  return {rect, card: await readSafariWindow(driver, cardId)};
}

async function readSafariWindow(driver: SafariGeometryDriver, id: string): Promise<SafariWindow> {
  return parseSafariWindow(id, await attributes(driver, id, CARD_ATTRIBUTES));
}

/** On windowed iPadOS, the WebView rect is window-local while WDA taps are screen-relative. */
export async function findSafariWindow(
  driver: SafariGeometryDriver,
  root: Rect,
  readScreen: () => Promise<{width: number; height: number}>,
): Promise<SafariWindow | undefined> {
  if (
    driver.cachedWdaStatus?.device !== 'ipad' ||
    !driver._supportsElementAttributes ||
    !(Number.parseInt(driver.cachedWdaStatus.os?.version ?? '', 10) >= 26)
  ) {
    return;
  }
  const {width, height} = await readScreen();
  if ((root.width === width && root.height === height) || (root.width === height && root.height === width)) {
    return;
  }
  const card = await readSafariWindow(driver, await findCard(driver));
  if (
    root.x !== 0 ||
    root.y !== 0 ||
    Math.abs(card.rect.width - root.width) > 1 ||
    Math.abs(card.rect.height - root.height) > 1
  ) {
    throw new Error('Safari window and WebView geometry disagree. Wait for the window to settle and retry.');
  }
  return card;
}
