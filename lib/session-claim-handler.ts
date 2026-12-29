import {setTimeout as delay} from 'node:timers/promises';

import type {AppiumLogger, IAppiumIpc, IIpcSubscription, IpcMessage} from '@appium/types';
import {errors} from 'appium/driver.js';
import {node, util} from 'appium/support.js';
import {waitForCondition} from 'asyncbox';

import {memoize} from './utils/index.js';

/** The part of the driver that the session claim handler uses. */
export interface SessionClaimDriver {
  readonly sessionId: string | null;
  readonly opts: {readonly udid?: string};
  readonly log: AppiumLogger;
  readonly eventEmitter: {emit(eventName: string, ...args: any[]): boolean};
  deleteSession(): Promise<void>;
}

export type SessionUdidIpcMessage = {
  udid: string;
  sessionId: string;
};

type AppiumIpcConstructor = new () => IAppiumIpc;
type IpcProvider = () => Promise<IAppiumIpc | undefined>;

// Name of BaseDriver's event, which makes the server drop the session and notify plugins
const UNEXPECTED_SHUTDOWN_EVENT = 'onUnexpectedShutdown';

export class SessionClaimHandler {
  static readonly CLAIMED_TOPIC = 'xcuitest:sessionUdidClaimed';
  static readonly CONTENDED_TOPIC = 'xcuitest:sessionUdidContended';
  static readonly RELEASED_TOPIC = 'xcuitest:sessionUdidReleased';

  private static readonly CONTENTION_PROBE_MS = 10;
  private static readonly RELEASE_WAIT_MS = 15000;

  private readonly startups = new WeakMap<
    SessionClaimDriver,
    {replacement: AbortController; finished: Promise<void>}
  >();
  private readonly pendingTeardownsByUdid = new Map<string, Set<Promise<void>>>();
  private readonly subscriptionsBySessionId = new Map<string, IIpcSubscription<SessionUdidIpcMessage>>();

  constructor(private readonly getIpc: IpcProvider) {}

  /** A replaced createSession owns its cleanup until it settles. Running sessions use unexpected shutdown. */
  beginStartup(driver: SessionClaimDriver) {
    const {promise, resolve} = Promise.withResolvers<void>();
    const replacement = new AbortController();
    const startup = {replacement, finished: promise};
    this.startups.set(driver, startup);
    return {
      throwIfReplaced: () => replacement.signal.throwIfAborted(),
      finish: () => {
        this.startups.delete(driver);
        resolve();
      },
    };
  }

  /** Subscribe the current session to udid claim messages from other sessions. */
  async registerActiveSession(driver: SessionClaimDriver): Promise<void> {
    const ipc = await this.getIpc();
    const udid = driver.opts.udid;
    const sessionId = driver.sessionId;
    if (!ipc || !udid || !sessionId) {
      return;
    }

    this.subscribeToClaims(driver, ipc, udid, sessionId);
  }

  /** Unsubscribe the current session from udid claim messages. */
  unregisterActiveSession(driver: SessionClaimDriver): void {
    const sessionId = driver.sessionId;
    if (!sessionId) {
      return;
    }

    this.subscriptionsBySessionId.get(sessionId)?.unsubscribe();
    this.subscriptionsBySessionId.delete(sessionId);
  }

  /** Publish this session's udid so any existing session on the same device can terminate. */
  async claimSessionUdid(driver: SessionClaimDriver): Promise<void> {
    await this.requestRelease(driver);
    const udid = driver.opts.udid;
    const signal = this.startups.get(driver)?.replacement.signal;
    signal?.throwIfAborted();
    if (udid) {
      await this.waitForPendingTeardowns(driver, udid);
      signal?.throwIfAborted();
    }
  }

  /** Tracks a session teardown, so that a new session on the same device does not start before it is complete. */
  async trackTeardown(driver: SessionClaimDriver, teardown: () => Promise<void>): Promise<void> {
    const udid = driver.opts.udid?.toLowerCase();
    if (!udid) {
      return await teardown();
    }

    const promise = teardown();
    const tracked = (async () => {
      try {
        await promise;
      } catch {
        // the failure is reported to the caller of trackTeardown()
      }
    })();
    const pending = this.pendingTeardownsByUdid.get(udid) ?? new Set<Promise<void>>();
    pending.add(tracked);
    this.pendingTeardownsByUdid.set(udid, pending);
    try {
      await promise;
    } finally {
      pending.delete(tracked);
      if (pending.size === 0 && this.pendingTeardownsByUdid.get(udid) === pending) {
        this.pendingTeardownsByUdid.delete(udid);
      }
    }
  }

  private subscribeToClaims(driver: SessionClaimDriver, ipc: IAppiumIpc, udid: string, sessionId: string): void {
    this.unregisterActiveSession(driver);

    const subscription = ipc.subscribe<SessionUdidIpcMessage>(
      SessionClaimHandler.CLAIMED_TOPIC,
      this.getPublisherId(driver),
    );
    // Several claims can arrive before the first contention acknowledgement finishes.
    // Share one shutdown and release notification for this active session.
    const terminate = memoize(() => this.terminateSessionOnRequest(driver, udid));
    const dispatch = async (message: IpcMessage<SessionUdidIpcMessage>) => {
      try {
        await this.handleSessionUdidMessage(driver, udid, sessionId, message, terminate);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        driver.log.warn(`Could not handle udid claim IPC message for session '${sessionId}': ${msg}`);
      }
    };
    subscription.on('message', (message) => {
      void dispatch(message);
    });
    this.subscriptionsBySessionId.set(sessionId, subscription);
  }

  private async waitForPendingTeardowns(driver: SessionClaimDriver, udid: string): Promise<void> {
    const pending = this.pendingTeardownsByUdid.get(udid.toLowerCase());
    if (!pending?.size) {
      return;
    }

    driver.log.debug(`Waiting for ${util.pluralize('session', pending.size, true)} to finish quitting`);
    const timer = new AbortController();
    // Stop only this claimant's wait. The next claimant still needs the original teardown.
    const replacement = this.startups.get(driver)?.replacement.signal;
    const signal = replacement ? AbortSignal.any([timer.signal, replacement]) : timer.signal;
    const timedOut = Symbol('timedOut');
    const timeout = (async () => {
      try {
        return await delay(SessionClaimHandler.RELEASE_WAIT_MS, timedOut, {signal});
      } catch {
        return undefined; // aborted
      }
    })();
    try {
      if ((await Promise.race([Promise.all(pending), timeout])) === timedOut) {
        throw new errors.SessionNotCreatedError(
          `Timed out after ${SessionClaimHandler.RELEASE_WAIT_MS}ms waiting for the previous session ` +
            `on udid '${udid}' to finish quitting.`,
        );
      }
    } finally {
      timer.abort();
    }
  }

  private async requestRelease(driver: SessionClaimDriver): Promise<void> {
    const ipc = await this.getIpc();
    if (!ipc) {
      driver.log.debug('Driver-instance IPC is unavailable. Skipping publication of the session udid.');
      return;
    }

    const udid = driver.opts.udid;
    const sessionId = driver.sessionId;
    if (!udid || !sessionId) {
      driver.log.debug('The session udid is not known yet. Skipping udid publication.');
      return;
    }

    const contendingSessionIds = new Set<string>();
    const releasedSessionIds = new Set<string>();
    const subscriptions: IIpcSubscription<SessionUdidIpcMessage>[] = [];

    try {
      const contendedSubscription = ipc.subscribe<SessionUdidIpcMessage>(
        SessionClaimHandler.CONTENDED_TOPIC,
        this.getPublisherId(driver),
      );
      subscriptions.push(contendedSubscription);
      const releasedSubscription = ipc.subscribe<SessionUdidIpcMessage>(
        SessionClaimHandler.RELEASED_TOPIC,
        this.getPublisherId(driver),
      );
      subscriptions.push(releasedSubscription);
      contendedSubscription.on('message', (message) => {
        if (this.isMatchingSessionUdidMessage(message, udid, sessionId)) {
          contendingSessionIds.add(message.data.sessionId);
        }
      });
      releasedSubscription.on('message', (message) => {
        if (this.isMatchingSessionUdidMessage(message, udid, sessionId)) {
          releasedSessionIds.add(message.data.sessionId);
        }
      });

      // Subscribe and publish in the same turn so two concurrent startups cannot claim each other.
      this.subscribeToClaims(driver, ipc, udid, sessionId);
      await ipc.publish<SessionUdidIpcMessage>(SessionClaimHandler.CLAIMED_TOPIC, this.getPublisherId(driver), {
        udid,
        sessionId,
      });
      await delay(SessionClaimHandler.CONTENTION_PROBE_MS);

      const startup = this.startups.get(driver);
      if (contendingSessionIds.size === 0) {
        return;
      }

      try {
        // A later claimant may itself be waiting for us. Leave the wait as soon as we are replaced.
        await waitForCondition(
          () =>
            startup?.replacement.signal.aborted || [...contendingSessionIds].every((id) => releasedSessionIds.has(id)),
          {
            waitMs: SessionClaimHandler.RELEASE_WAIT_MS,
            intervalMs: 50,
          },
        );
        if (startup?.replacement.signal.aborted) {
          return;
        }
        driver.log.debug(
          `Received release confirmation from ` +
            `${util.pluralize('session', contendingSessionIds.size, true)} for udid '${udid}'`,
        );
      } catch {
        const pendingSessionIds = [...contendingSessionIds].filter((id) => !releasedSessionIds.has(id));
        throw new errors.SessionNotCreatedError(
          `Timed out after ${SessionClaimHandler.RELEASE_WAIT_MS}ms waiting for ` +
            `${util.pluralize('session', pendingSessionIds.length, true)} ` +
            `[${pendingSessionIds.join(', ')}] to release udid '${udid}'.`,
        );
      }
    } finally {
      subscriptions.forEach((sub) => sub.unsubscribe());
    }
  }

  /** @internal Exposed for unit tests. */
  resetForTesting(): void {
    this.pendingTeardownsByUdid.clear();
    for (const subscription of this.subscriptionsBySessionId.values()) {
      subscription.unsubscribe();
    }
    this.subscriptionsBySessionId.clear();
  }

  private async handleSessionUdidMessage(
    driver: SessionClaimDriver,
    udid: string,
    sessionId: string,
    message: IpcMessage<SessionUdidIpcMessage>,
    terminate: () => Promise<void>,
  ): Promise<void> {
    if (!this.isMatchingSessionUdidMessage(message, udid, sessionId)) {
      return;
    }

    // Mark the startup before yielding to IPC. It may finish while we publish the contention.
    const startup = this.startups.get(driver);
    startup?.replacement.abort(
      new errors.SessionNotCreatedError(`This session was replaced by a newer one on the same device (udid '${udid}')`),
    );
    try {
      await this.publishSessionUdidContended(driver, udid, sessionId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      driver.log.warn(`Could not publish udid contention message for session '${sessionId}': ${msg}`);
    }

    driver.log.warn(
      `Session '${message.data.sessionId}' is starting on udid '${udid}', which is already in use ` +
        `by another session identified by ${sessionId}. Running multiple parallel sessions on the same ` +
        `device is highly discouraged. Consider enabling the Appium server's '--session-override' flag ` +
        `and make sure to properly quit the previous session before starting a new one. ` +
        `Terminating the obsolete session.`,
    );
    if (startup) {
      await startup.finished;
      await this.publishSessionUdidReleased(driver.log, udid, sessionId, this.getPublisherId(driver));
      return;
    }
    await terminate();
  }

  private async publishSessionUdidContended(
    driver: SessionClaimDriver,
    udid: string,
    sessionId: string,
  ): Promise<void> {
    const ipc = await this.getIpc();
    if (!ipc || !udid || !sessionId) {
      return;
    }

    await ipc.publish<SessionUdidIpcMessage>(SessionClaimHandler.CONTENDED_TOPIC, this.getPublisherId(driver), {
      udid,
      sessionId,
    });
  }

  private async terminateSessionOnRequest(driver: SessionClaimDriver, udid: string): Promise<void> {
    const sessionId = driver.sessionId ?? undefined;
    const publisherId = sessionId ? this.getPublisherId(driver) : undefined;
    const {log} = driver;

    try {
      // startUnexpectedShutdown() would also turn proxyCommand() into a no-op and so skip the DELETE
      // on a retained WDA. Only notify the server (it drops the session), then tear down normally.
      driver.eventEmitter.emit(
        UNEXPECTED_SHUTDOWN_EVENT,
        new errors.NoSuchDriverError(
          `This session has been replaced by a newer one on the same device (udid '${udid}')`,
        ),
      );
      await driver.deleteSession();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.warn(`Could not terminate session '${sessionId}' on IPC request: ${msg}`);
    }

    await this.publishSessionUdidReleased(log, udid, sessionId, publisherId);
  }

  private async publishSessionUdidReleased(
    log: AppiumLogger,
    udid: string,
    sessionId: string | undefined,
    publisherId: string | undefined,
  ): Promise<void> {
    try {
      const ipc = await this.getIpc();
      if (!ipc || !udid || !sessionId || !publisherId) {
        return;
      }

      await ipc.publish<SessionUdidIpcMessage>(SessionClaimHandler.RELEASED_TOPIC, publisherId, {
        udid,
        sessionId,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.warn(`Could not publish udid release message for session '${sessionId}': ${msg}`);
    }
  }

  private getPublisherId(driver: SessionClaimDriver): string {
    return node.getObjectId(driver);
  }

  private isMatchingSessionUdidMessage(
    message: IpcMessage<SessionUdidIpcMessage>,
    udid: string,
    sessionId: string | undefined,
  ): boolean {
    return message.data.udid.toLowerCase() === udid.toLowerCase() && message.data.sessionId !== sessionId;
  }
}

const loadSharedIpc = memoize(async function loadSharedIpc(): Promise<IAppiumIpc | undefined> {
  try {
    const {AppiumIpc} = (await import('appium/driver.js')) as {AppiumIpc?: AppiumIpcConstructor};
    return AppiumIpc ? new AppiumIpc() : undefined;
  } catch {
    return undefined;
  }
});

export const sessionClaimHandler = new SessionClaimHandler(loadSharedIpc);

/**
 * @internal Exposed for unit tests.
 */
export function setSharedIpcForTesting(ipc: IAppiumIpc | undefined): void {
  loadSharedIpc.cache.set(undefined, Promise.resolve(ipc));
}

/**
 * @internal Exposed for unit tests.
 */
export function resetDriverInstanceIpcForTesting(): void {
  sessionClaimHandler.resetForTesting();
  loadSharedIpc.cache.clear();
}
