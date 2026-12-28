import type {ActionSequence, Position, Rect} from '@appium/types';
import {errors} from 'appium/driver.js';
import {util} from 'appium/support.js';
import {sleep} from 'asyncbox';

import {hasWebElementId, isPlainObject} from '../../utils/index.js';

/** The part of the driver that proxies W3C actions to WDA. */
export interface ActionsDriver {
  readonly log: {debug(...args: any[]): void};
  proxyCommand<TReq = any, TRes = unknown>(url: string, method: 'GET' | 'POST' | 'DELETE', body?: TReq): Promise<TRes>;
}

interface ActionsPhase {
  isKeys: boolean;
  start: number;
  end: number;
}

/** Called directly before each request to WDA, also for keys. Returns the actions to send. */
type PreparePhase = (
  actions: ActionSequence[],
  phase: {isKeys: boolean; areKeysNext: boolean},
) => Promise<ActionSequence[]>;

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
 * content this way. `AtomsBackend` passes `preparePhase`, which turns web element origins into
 * native coordinates, and checks before keys that the touch before them reached its text field.
 *
 * XCTest never types text that follows a touch in the same request, so touches and keys are sent separately.
 * `preparePhase` is called for each request and not once for all, because the previous request can move
 * the content.
 *
 * @throws {errors.InvalidArgumentError} If actions contain web elements and there is no `preparePhase`
 */
export async function performActionsViaWDA(
  driver: ActionsDriver,
  actions: ActionSequence[],
  preparePhase?: PreparePhase,
): Promise<void> {
  if (!preparePhase) {
    assertNoWebElements(actions);
  }
  const phases = splitTouchesAndKeys(actions);
  if (phases.length < 2) {
    const phase = {isKeys: !!phases[0]?.isKeys, areKeysNext: false};
    await sendActions(driver, (await preparePhase?.(actions, phase)) ?? actions);
    return;
  }

  const positions = new Map<string, Position>();
  for (const [index, {isKeys, start, end}] of phases.entries()) {
    const sources = actions.filter(({type}) => (type === 'key') === isKeys);
    const startedActions = sources.map(
      (source) =>
        ({
          ...source,
          actions: withStartPosition(getItems(source).slice(start, end), positions.get(source.id)),
        }) as ActionSequence,
    );
    const areKeysNext = !!phases[index + 1]?.isKeys;
    const phaseActions = (await preparePhase?.(startedActions, {isKeys, areKeysNext})) ?? startedActions;
    for (const [sourceIndex, source] of phaseActions.entries()) {
      if (!isKeys && startsFromPosition(getItems(sources[sourceIndex]).slice(end))) {
        const position = await getEndPosition(driver, getItems(source));
        if (position) {
          positions.set(source.id, position);
        }
      }
    }
    // WDA opens a touch for a move without `pointerDown`, and nothing would end it
    const pressingActions = phaseActions.filter((source) =>
      getItems(source).some(({type}) => !['pause', 'pointerMove'].includes(type)),
    );
    if (pressingActions.length > 0) {
      await sendActions(driver, pressingActions);
    }
    const pauseMs = getDuration(actions, pressingActions.length > 0 ? end : start, phases[index + 1]?.start);
    if (pauseMs > 0) {
      await sleep(pauseMs);
    }
  }
}

async function sendActions(driver: ActionsDriver, actions: ActionSequence[]): Promise<void> {
  const preprocessedActions = preprocessActions(actions);
  driver.log.debug(`Preprocessed actions: ${JSON.stringify(preprocessedActions, null, '  ')}`);
  await driver.proxyCommand('/actions', 'POST', {actions: preprocessedActions});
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

function getItems(source: ActionSequence): any[] {
  return source.actions || [];
}

function getStepsCount(actions: ActionSequence[]): number {
  return Math.max(0, ...actions.map((source) => getItems(source).length));
}

/** Gets the time of the steps from `start` to `end`. Items with the same index belong to the same step. */
function getDuration(actions: ActionSequence[], start: number, end = getStepsCount(actions)): number {
  let result = 0;
  for (let step = start; step < end; step++) {
    result += Math.max(...actions.map((source) => getItems(source)[step]?.duration ?? 0));
  }
  return result;
}

/**
 * Splits the actions at each change between touches and keys.
 *
 * Items with the same index belong to the same step, and only the zero-duration pauses show it.
 * There is no split if a step has both inputs, or if a finger or a key is down during the change.
 */
function splitTouchesAndKeys(actions: ActionSequence[]): ActionsPhase[] {
  const sources = actions.map((source) => ({id: source.id, isKeys: source.type === 'key', items: getItems(source)}));
  const phases: ActionsPhase[] = [];
  const pressed = new Set<string>();
  for (let step = 0; step < getStepsCount(actions); step++) {
    const active = sources.filter(({items}) => items[step] && items[step].type !== 'pause');
    if (active.length === 0) {
      continue;
    }
    const {isKeys} = active[0];
    const phase = phases.at(-1);
    if (active.some((source) => source.isKeys !== isKeys) || (phase && phase.isKeys !== isKeys && pressed.size > 0)) {
      return [];
    }
    if (phase?.isKeys === isKeys) {
      phase.end = step + 1;
    } else {
      phases.push({isKeys, start: phase ? step : 0, end: step + 1});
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
  return phases;
}

/** Whether the first item that is not a pause needs the position where the pointer is. */
function startsFromPosition(items: any[]): boolean {
  const first = items.find(({type}) => type !== 'pause');
  return !!first && (first.type !== 'pointerMove' || first.origin === 'pointer');
}

/** WDA does not know where the previous request left the pointer. */
function withStartPosition(items: any[], position?: Position): any[] {
  if (!position || !startsFromPosition(items)) {
    return items;
  }
  const index = items.findIndex(({type}) => type !== 'pause');
  const first = items[index];
  return first.type === 'pointerMove'
    ? items.with(index, {...first, origin: 'viewport', ...addOffset(position, first)})
    : items.toSpliced(index, 0, {type: 'pointerMove', duration: 0, origin: 'viewport', ...position});
}

/** Gets the point where the items leave the pointer. It stays there, also if its element moves later. */
async function getEndPosition(driver: ActionsDriver, items: any[]): Promise<Position | undefined> {
  const moves = items.filter(({type}) => type === 'pointerMove');
  const lastIndex = moves.findLastIndex(({origin}) => origin !== 'pointer');
  if (lastIndex < 0) {
    return;
  }
  const {origin = 'viewport'} = moves[lastIndex];
  let start = {x: 0, y: 0};
  if (origin !== 'viewport') {
    const {x, y, width, height} = await driver.proxyCommand<any, Rect>(
      `/element/${util.unwrapElement(origin)}/rect`,
      'GET',
    );
    start = {x: x + width / 2, y: y + height / 2};
  }
  return moves.slice(lastIndex).reduce(addOffset, start);
}

function addOffset({x, y}: Position, offset: Partial<Position>): Position {
  return {x: x + (offset.x ?? 0), y: y + (offset.y ?? 0)};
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
