import type {ActionSequence} from '@appium/types';
import {errors} from 'appium/driver.js';
import {sleep} from 'asyncbox';

import {hasWebElementId, isPlainObject} from '../../utils/index.js';

/** The part of the driver that proxies W3C actions to WDA. */
export interface ActionsDriver {
  readonly log: {debug(...args: any[]): void};
  proxyCommand<TReq = any, TRes = unknown>(url: string, method: 'GET' | 'POST' | 'DELETE', body?: TReq): Promise<TRes>;
}

interface ActionsPhase {
  phaseActions: ActionSequence[];
  pauseMs: number;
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
 * XCTest never types text that follows a touch in the same request, so touches and keys are sent separately.
 *
 * @throws {errors.InvalidArgumentError} If actions still contain web elements
 */
export async function performActionsViaWDA(driver: ActionsDriver, actions: ActionSequence[]): Promise<void> {
  assertNoWebElements(actions);
  for (const {phaseActions, pauseMs} of splitTouchesAndKeys(actions)) {
    const preprocessedActions = preprocessActions(phaseActions);
    driver.log.debug(`Preprocessed actions: ${JSON.stringify(preprocessedActions, null, '  ')}`);
    await driver.proxyCommand('/actions', 'POST', {actions: preprocessedActions});
    if (pauseMs > 0) {
      await sleep(pauseMs);
    }
  }
}

function preprocessActions(actions: ActionSequence[]) {
  // This is mandatory, since WDA only supports TOUCH pointer type
  // and Selenium API uses MOUSE as the default one
  return actions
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
}

/**
 * Splits the actions at each change between touches and keys.
 *
 * Items with the same index belong to the same step, and only the zero-duration pauses show it.
 * Actions stay together if a step has both inputs, or if a finger or a key is down during the change.
 */
function splitTouchesAndKeys(actions: ActionSequence[]): ActionsPhase[] {
  const together = [{phaseActions: actions, pauseMs: 0}];
  const sources = actions.map(({id, type, actions: items}) => ({
    id,
    isKeys: type === 'key',
    items: (items || []) as any[],
  }));
  const stepsCount = Math.max(0, ...sources.map(({items}) => items.length));
  const phases: {isKeys: boolean; start: number; end: number}[] = [];
  const pressed = new Set<string>();
  for (let step = 0; step < stepsCount; step++) {
    const active = sources.filter(({items}) => items[step] && items[step].type !== 'pause');
    if (active.length === 0) {
      continue;
    }
    const {isKeys} = active[0];
    const phase = phases.at(-1);
    if (active.some((source) => source.isKeys !== isKeys) || (phase && phase.isKeys !== isKeys && pressed.size > 0)) {
      return together;
    }
    if (phase?.isKeys === isKeys) {
      phase.end = step + 1;
    } else {
      phases.push({isKeys, start: step, end: step + 1});
    }
    for (const {id, items} of active) {
      const {type, value, button} = items[step];
      const input = `${id}:${value ?? button}`;
      if (['keyDown', 'pointerDown'].includes(type)) {
        pressed.add(input);
      } else if (['keyUp', 'pointerUp'].includes(type)) {
        pressed.delete(input);
      }
    }
  }
  if (phases.length < 2) {
    return together;
  }
  phases[0].start = 0;
  return phases.map(({isKeys, start, end}, index) => {
    let pauseMs = 0;
    for (let step = end; step < (phases[index + 1]?.start ?? end); step++) {
      pauseMs += Math.max(...sources.map(({items}) => items[step]?.duration ?? 0));
    }
    const phaseActions = actions
      .filter((_, sourceIndex) => sources[sourceIndex].isKeys === isKeys)
      .map((source) => ({...source, actions: withStartPosition(source.actions || [], start, end)}) as ActionSequence);
    return {phaseActions, pauseMs};
  });
}

/** Gets the items of one phase. WDA does not know where the previous phase left the pointer. */
function withStartPosition(items: any[], start: number, end: number): any[] {
  const result = items.slice(start, end);
  const firstIndex = result.findIndex(({type}) => type !== 'pause');
  const position = items.slice(0, start).reduce(movePointer, undefined);
  if (firstIndex < 0 || !position) {
    return result;
  }
  if (result[firstIndex].type === 'pointerMove') {
    result[firstIndex] = movePointer(position, result[firstIndex]);
  } else {
    result.splice(firstIndex, 0, {...position, duration: 0});
  }
  return result;
}

function movePointer(position: any, item: any): any {
  if (item.type !== 'pointerMove') {
    return position;
  }
  return position && item.origin === 'pointer'
    ? {...item, origin: position.origin, x: (position.x ?? 0) + item.x, y: (position.y ?? 0) + item.y}
    : item;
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
