import type {ActionSequence} from '@appium/types';
import {errors} from 'appium/driver.js';

import {hasWebElementId, isPlainObject} from '../../utils/index.js';

/** The part of the driver that proxies W3C actions to WDA. */
export interface ActionsDriver {
  readonly log: {debug(...args: any[]): void};
  readonly webElementsCache: {has(key: string): boolean};
  proxyCommand<TReq = any, TRes = unknown>(url: string, method: 'GET' | 'POST' | 'DELETE', body?: TReq): Promise<TRes>;
}

/**
 * Proxies a W3C action sequence to WDA's native `/actions` endpoint, which drives real touch
 * input against whatever's on screen - including the rendered content of a web view, as long as
 * no action in the sequence originates from a web element (WDA has no notion of those).
 *
 * Automatically converts MOUSE pointer type to TOUCH and filters out zero-duration pauses, since
 * these exist only to paper over WDA's limitations.
 *
 * Shared by the native-context path above and {@linkcode AtomsBackend}'s `performActions` -
 * atoms have no actions implementation of their own, but WDA can still drive on-screen web
 * content this way. `AtomsBackend` resolves web element origins into native coordinates before
 * calling this, so by the time actions reach here from that path they are already element-free.
 *
 * @throws {errors.InvalidArgumentError} If actions still contain web elements
 */
export async function performActionsViaWDA(driver: ActionsDriver, actions: ActionSequence[]): Promise<void> {
  assertNoWebElements(driver, actions);
  // This is mandatory, since WDA only supports TOUCH pointer type
  // and Selenium API uses MOUSE as the default one
  const preprocessedActions = actions
    .map((action) => ({
      ...action,
      ...(action.type === 'pointer'
        ? {
            parameters: {
              pointerType: 'touch',
            },
          }
        : {}),
    }))
    .map((action) => {
      const modifiedAction = structuredClone(action) || {};
      // Selenium API unexpectedly inserts zero pauses, which are not supported by WDA
      modifiedAction.actions = (action.actions || []).filter(
        (innerAction) => !(innerAction.type === 'pause' && innerAction.duration === 0),
      ) as any;
      return modifiedAction;
    });
  driver.log.debug(`Preprocessed actions: ${JSON.stringify(preprocessedActions, null, '  ')}`);
  await driver.proxyCommand('/actions', 'POST', {actions: preprocessedActions});
}

/**
 * Asserts that the action sequence does not contain web elements.
 *
 * A native-context action legitimately can reference a native element as its origin (WDA
 * understands those just fine) - it is wrapped exactly the same way a web element is, so
 * {@linkcode hasWebElementId} is used to confirm an element-shaped origin is actually a *web*
 * element (tracked in `webElementsCache`) before rejecting it.
 *
 * @param driver - The driver instance, used to distinguish web elements from native ones
 * @param actionSeq - Action sequence to check
 * @throws {errors.InvalidArgumentError} If web elements are found in the action sequence
 */
function assertNoWebElements(driver: ActionsDriver, actionSeq: ActionSequence[]): void {
  const isOriginWebElement = (gesture: any) =>
    isPlainObject(gesture) && hasWebElementId(driver.webElementsCache, gesture.origin);
  const hasWebElements = actionSeq.some((action) => (action?.actions || []).some(isOriginWebElement));
  if (hasWebElements) {
    throw new errors.InvalidArgumentError(
      `Your W3C action contains one or more web elements, which cannot be automatically mapped ` +
        `to the current context. Web elements are only automatically resolved to native ` +
        `coordinates when performActions is called from within the web view context they came ` +
        `from. Switch back into that web view context before performing this action, or map ` +
        `their absolute web coordinates to native context coordinates yourself and pass those instead.`,
    );
  }
}
