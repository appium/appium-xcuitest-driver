import type {ActionSequence} from '@appium/types';
import {errors} from 'appium/driver.js';
import * as semver from 'semver';

import {hasWebElementId, isPlainObject} from '../../utils/index.js';

/** The part of the driver that proxies W3C actions to WDA. */
export interface ActionsDriver {
  readonly cachedWdaStatus?: {build?: {version?: unknown}; os?: {name?: string}} | null;
  readonly log: {debug(...args: any[]): void};
  proxyCommand<TReq = any, TRes = unknown>(url: string, method: 'GET' | 'POST' | 'DELETE', body?: TReq): Promise<TRes>;
}

/**
 * Proxies a W3C action sequence to WDA's native `/actions` endpoint, which drives real touch
 * input against whatever's on screen - including the rendered content of a web view, as long as
 * no action in the sequence originates from a web element (WDA has no notion of those).
 *
 * Converts pointer sources to touch. A zero-duration pause keeps later actions aligned with
 * other input sources. Only remove it for older agents that lack shared tick support.
 *
 * Shared by the native-context path and {@linkcode AtomsBackend}'s `performActions` -
 * atoms have no actions implementation of their own, but WDA can still drive on-screen web
 * content this way. `AtomsBackend` resolves web element origins into native coordinates before
 * calling this, so by the time actions reach here from that path they are already element-free.
 *
 * @throws {errors.InvalidArgumentError} If actions still contain web elements
 */
export async function performActionsViaWDA(driver: ActionsDriver, actions: ActionSequence[]): Promise<void> {
  assertNoWebElements(actions);
  // Externally managed WDA can differ from the version bundled with the driver.
  // tvOS and watchOS share the release number but lack the iOS actions synthesizer.
  const {build, os} = driver.cachedWdaStatus ?? {};
  const version = build?.version;
  const supportsTicks =
    os?.name !== 'tvOS' &&
    os?.name !== 'watchOS' &&
    typeof version === 'string' &&
    semver.satisfies(version, '>=17.9.0');
  const preprocessedActions = actions.map((source) => {
    const items = source.actions ?? [];
    return {
      ...source,
      ...(source.type === 'pointer' ? {parameters: {pointerType: 'touch'}} : {}),
      actions: supportsTicks ? items : items.filter((item) => !(item.type === 'pause' && item.duration === 0)),
    };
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
