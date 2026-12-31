import type {ActionSequence} from '@appium/types';
import {errors} from 'appium/driver.js';

import {hasWebElementId, isPlainObject} from '../../utils/index.js';

/** The part of the driver that proxies W3C actions to WDA. */
export interface ActionsDriver {
  readonly cachedWdaStatus?: {supportsW3CActionTicks?: boolean} | null;
  readonly log: {debug(...args: any[]): void};
  proxyCommand<TReq = any, TRes = unknown>(url: string, method: 'GET' | 'POST' | 'DELETE', body?: TReq): Promise<TRes>;
}

/**
 * Sends native actions to WDA. Some clients send mouse actions for finger gestures, so
 * the default maps all pointers to touch. Native sessions can opt into explicit mouse
 * and pen input. AtomsBackend keeps touch mapping after resolving web element origins.
 *
 * @param driver - Driver connected to WDA
 * @param actions - Actions with native coordinates or native element origins
 * @param useNativePointerTypes - Forward explicit pointer types while keeping touch as the default
 *
 * @throws {errors.InvalidArgumentError} If actions still contain web elements
 */
export async function performActionsViaWDA(
  driver: ActionsDriver,
  actions: ActionSequence[],
  useNativePointerTypes = false,
): Promise<void> {
  assertNoWebElements(actions);
  const supportsTicks = driver.cachedWdaStatus?.supportsW3CActionTicks === true;
  const preprocessedActions = actions.map((source) => {
    const items = source.actions ?? [];
    const prepared = {
      ...source,
      actions: supportsTicks ? items : items.filter((item) => !(item.type === 'pause' && item.duration === 0)),
    };
    if (source.type !== 'pointer') {
      return prepared;
    }
    if (!useNativePointerTypes) {
      return {...prepared, parameters: {pointerType: 'touch'}};
    }
    // WDA defaults to mouse. Supply touch only for omissions, leaving invalid input for WDA to reject.
    const {parameters} = source;
    if (parameters === undefined || (isPlainObject(parameters) && parameters.pointerType === undefined)) {
      return {...prepared, parameters: {...parameters, pointerType: 'touch'}};
    }
    return prepared;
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
 * element before rejecting it.
 *
 * @param actionSeq - Action sequence to check
 * @throws {errors.InvalidArgumentError} If web elements are found in the action sequence
 */
function assertNoWebElements(actionSeq: ActionSequence[]): void {
  const isOriginWebElement = (gesture: any) => isPlainObject(gesture) && hasWebElementId(gesture.origin);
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
