import type {EventEmitter} from 'node:events';

import {NATIVE_WIN} from '../constants.js';
import type {LogEntry, LogListener} from '../types.js';
import {BIDI_EVENT_NAME, LOG_ENTRY_ADDED_EVENT} from './constants.js';
import {hasSubscribers} from './helpers.js';
import {makeLogEntryAddedEvent} from './models.js';

/** The part of the driver that forwards log entries to BiDi. */
export interface BiDiLogDriver {
  readonly bidiEventSubs: Record<string, string[]>;
  readonly eventEmitter: {emit(eventName: string, ...args: any[]): boolean};
}

export interface BiDiListenerProperties {
  type: string;
  srcEventName?: string;
  /** A function is resolved per entry, for logs that follow the current context. */
  context?: string | (() => string);
  entryTransformer?: (x: any) => LogEntry;
}

/**
 * Assigns a BiDi log listener to the given log emitter.
 *
 * https://w3c.github.io/webdriver-bidi/#event-log-entryAdded
 *
 * @template EE extends EventEmitter
 * @param driver - The driver instance
 * @param logEmitter - The event emitter to attach the listener to
 * @param properties - Configuration for the BiDi listener
 * @returns A tuple containing the log emitter and the listener function
 */
export function assignBiDiLogListener<EE extends EventEmitter>(
  driver: BiDiLogDriver,
  logEmitter: EE,
  properties: BiDiListenerProperties,
): [EE, LogListener] {
  const {type, context: contextOrGetter = NATIVE_WIN, srcEventName = 'output', entryTransformer} = properties;
  const listener: LogListener = (logEntry: LogEntry) => {
    const context = typeof contextOrGetter === 'function' ? contextOrGetter() : contextOrGetter;
    if (!hasSubscribers(driver, LOG_ENTRY_ADDED_EVENT, context)) {
      return;
    }
    const finalEntry = entryTransformer ? entryTransformer(logEntry) : logEntry;
    driver.eventEmitter.emit(BIDI_EVENT_NAME, makeLogEntryAddedEvent(finalEntry, context, type));
  };
  logEmitter.on(srcEventName, listener);
  return [logEmitter, listener];
}
