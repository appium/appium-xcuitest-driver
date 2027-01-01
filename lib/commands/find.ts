import type {Element, AppiumLogger} from '@appium/types';
import {errors, isErrorType} from 'appium/driver.js';
import {util} from 'appium/support.js';

import {cssToNativeLocator, WDA_CLASS_CHAIN_STRATEGY} from '../css/index.js';
import type {XCUITestDriver} from '../driver.js';
import {isConditionUnmetError, isEmpty} from '../utils/index.js';
import type {AllowedHttpMethod} from './types.js';

declare module '../driver.js' {
  interface XCUITestDriver {
    findElOrEls(strategy: string, selector: string, mult: true, context?: any): Promise<Element[]>;
    findElOrEls(strategy: string, selector: string, mult: false, context?: any): Promise<Element>;
    findElOrEls(strategy: string, selector: string, mult: boolean, context?: any): Promise<Element | Element[]>;
    findNativeElementOrElements(strategy: string, selector: string, mult: true, context?: any): Promise<Element[]>;
    findNativeElementOrElements(strategy: string, selector: string, mult: false, context?: any): Promise<Element>;
    findNativeElementOrElements(
      strategy: string,
      selector: string,
      mult: boolean,
      context?: any,
    ): Promise<Element | Element[]>;
    doNativeFind(strategy: string, selector: string, mult: true, context?: any): Promise<Element[]>;
    doNativeFind(strategy: string, selector: string, mult: false, context?: any): Promise<Element>;
    doNativeFind(strategy: string, selector: string, mult: boolean, context?: any): Promise<Element | Element[]>;
    getFirstVisibleChild(...args: Parameters<typeof getFirstVisibleChild>): ReturnType<typeof getFirstVisibleChild>;
  }
}

/**
 * Finds elements, delegating to web or native based on context.
 */
export async function findElOrEls(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: true,
  context?: any,
): Promise<Element[]>;
export async function findElOrEls(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: false,
  context?: any,
): Promise<Element>;
export async function findElOrEls(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: boolean,
  context?: any,
): Promise<Element | Element[]>;
export async function findElOrEls(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: boolean,
  context?: any,
): Promise<Element | Element[]>;
export async function findElOrEls(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: boolean,
  context?: any,
): Promise<Element | Element[]> {
  if (this.isWebview()) {
    return mult
      ? await this._webExecutionBackend.findElements(strategy, selector, context)
      : await this._webExecutionBackend.findElement(strategy, selector, context);
  }
  return mult
    ? await this.findNativeElementOrElements(strategy, selector, true, context)
    : await this.findNativeElementOrElements(strategy, selector, false, context);
}

/**
 * Finds elements natively with strategy/selector rewriting for WDA.
 */
export async function findNativeElementOrElements(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: true,
  context?: any,
): Promise<Element[]>;
export async function findNativeElementOrElements(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: false,
  context?: any,
): Promise<Element>;
export async function findNativeElementOrElements(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: boolean,
  context?: any,
): Promise<Element | Element[]>;
export async function findNativeElementOrElements(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: boolean,
  context?: any,
): Promise<Element | Element[]> {
  const initSelector = selector;
  let rewroteSelector = false;
  if (strategy === '-ios predicate string') {
    strategy = 'predicate string';
  } else if (strategy === '-ios class chain') {
    strategy = WDA_CLASS_CHAIN_STRATEGY;
  } else if (strategy === 'css selector') {
    ({strategy, selector} = await cssToNativeLocator(selector));
  }

  if (strategy === 'class name') {
    if (selector.startsWith('UIA')) {
      selector = selector.substring(3);
    }
    if (!selector.startsWith('XCUIElementType')) {
      selector = stripViewFromSelector(`XCUIElementType${selector}`);
      rewroteSelector = true;
    }
  }

  if (strategy === 'xpath' && MAGIC_FIRST_VIS_CHILD_SEL.test(selector)) {
    return await this.getFirstVisibleChild(mult, context);
  } else if (strategy === 'xpath' && MAGIC_SCROLLABLE_SEL.test(selector)) {
    [strategy, selector] = rewriteMagicScrollable(mult, this.log);
  } else if (strategy === 'xpath') {
    selector = selector.replace(/(^|\/)(UIA)([^[/]+)/g, (str, g1, _g2, g3) => {
      rewroteSelector = true;
      return g1 + stripViewFromSelector(`XCUIElementType${g3}`);
    });
    if (rewroteSelector) {
      warnAboutLegacyUiaXpath(this);
    }
  }

  if (rewroteSelector) {
    this.log.info(
      `Rewrote incoming selector from '${initSelector}' to ` +
        `'${selector}' to match XCUI type. You should consider ` +
        `updating your tests to use the new selectors directly`,
    );
  }

  return mult
    ? await this.doNativeFind(strategy, selector, true, context)
    : await this.doNativeFind(strategy, selector, false, context);
}

/**
 * Finds elements natively and returns either a single element or an array depending on `mult`.
 *
 * Returns an array when `mult` is true; otherwise returns a single element.
 */
export async function doNativeFind(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: true,
  context?: any,
): Promise<Element[]>;
export async function doNativeFind(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: false,
  context?: any,
): Promise<Element>;
export async function doNativeFind(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: boolean,
  context?: any,
): Promise<Element | Element[]>;
export async function doNativeFind(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: boolean,
  context?: any,
): Promise<Element | Element[]>;
export async function doNativeFind(
  this: XCUITestDriver,
  strategy: string,
  selector: string,
  mult: boolean,
  context?: any,
): Promise<Element | Element[]> {
  const ctx = context ? util.unwrapElement(context) : null;
  const endpoint = `/element${ctx ? `/${ctx}/element` : ''}${mult ? 's' : ''}`;

  const body = {
    using: strategy,
    value: selector,
  };

  const method: AllowedHttpMethod = 'POST';

  let els: Element[] | Element = [];
  // A stale parent can be a passing snapshot failure, so it is retried and only
  // reported if it is still the outcome when the wait ends
  let staleError: unknown;
  const performLookup = async () => {
    staleError = undefined;
    try {
      els = (await this.proxyCommand(endpoint, method, body)) as Element[] | Element;
    } catch (err: any) {
      // E.g. a find with more matches than the elements cache holds, if the policy is to throw
      // A broken locator must not look like "nothing matched"
      if (isErrorType(err, errors.InvalidArgumentError) || isErrorType(err, errors.InvalidSelectorError)) {
        throw err;
      }
      if (ctx && isErrorType(err, errors.StaleElementReferenceError)) {
        staleError = err;
      }
      els = [] as Element[];
    }
    return !isEmpty(els as Element[]);
  };
  try {
    if (!this.sessionId) {
      await performLookup();
    } else {
      await this.implicitWaitForCondition(performLookup);
    }
  } catch (err: any) {
    if (isConditionUnmetError(err)) {
      els = [] as Element[];
    } else {
      throw err;
    }
  }
  if (staleError) {
    throw staleError;
  }
  if (mult) {
    return Array.isArray(els) ? els : [els];
  }
  if (Array.isArray(els)) {
    if (isEmpty(els)) {
      throw new errors.NoSuchElementError();
    }
    return els[0];
  }
  if (!els) {
    throw new errors.NoSuchElementError();
  }
  return els;
}

/**
 * Finds the first visible child element inside a context.
 */
export async function getFirstVisibleChild(
  this: XCUITestDriver,
  mult: boolean,
  context: Element | string | null,
): Promise<Element> {
  this.log.info(`Getting first visible child`);
  if (mult) {
    throw new Error('Cannot get multiple first visible children!');
  }
  if (!context) {
    throw new Error('Cannot get first visible child without a context element');
  }
  return await this.doNativeFind(WDA_CLASS_CHAIN_STRATEGY, '*[`visible == 1`][1]', false, context);
}

const MAGIC_FIRST_VIS_CHILD_SEL = /\/\*\[@firstVisible\s*=\s*('|")true\1\]/;
const MAGIC_SCROLLABLE_SEL = /\/\/\*\[@scrollable\s*=\s*('|")true\1\]/;

function stripViewFromSelector(selector: string): string {
  const keepView = [
    'XCUIElementTypeScrollView',
    'XCUIElementTypeCollectionView',
    'XCUIElementTypeTextView',
    'XCUIElementTypeWebView',
  ].includes(selector);

  if (!keepView && selector.indexOf('View') === selector.length - 4) {
    return selector.substring(0, selector.length - 4);
  }
  return selector;
}

function rewriteMagicScrollable(mult: boolean, log: AppiumLogger | null = null): [string, string] {
  const pred = ['ScrollView', 'Table', 'CollectionView', 'WebView']
    .map((t) => `type == "XCUIElementType${t}"`)
    .join(' OR ');
  const strategy = WDA_CLASS_CHAIN_STRATEGY;
  let selector = '**/*[`' + pred + '`]';
  if (!mult) {
    selector += '[1]';
  }
  log?.info('Rewrote request for scrollable descendants to class chain ' + `format with selector '${selector}'`);
  return [strategy, selector];
}

/**
 * Logs a deprecation warning about legacy UIA class names in xpath locators once per session.
 */
function warnAboutLegacyUiaXpath(driver: XCUITestDriver): void {
  if (driver._hasWarnedAboutLegacyUiaXpath) {
    return;
  }
  driver._hasWarnedAboutLegacyUiaXpath = true;
  driver.log.warn(
    'Legacy UIA class names in xpath locators are deprecated. Their automatic replacement ' +
      'with XCUIElementType class names will be removed in the next major driver version, ' +
      'and such locators will then fail. Use native XCUIElementType class names instead.',
  );
}
