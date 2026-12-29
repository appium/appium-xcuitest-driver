import {setImmediate as nextTurn, setTimeout as delay} from 'node:timers/promises';

import type {AppiumLogger, IAppiumIpc, IIpcSubscription, IpcMessage} from '@appium/types';
import {errors} from 'appium/driver.js';
import {node, util} from 'appium/support.js';
import {AsyncLock, LockTimeoutError, withTimeout} from 'asyncbox';

import {memoize} from './utils/index.js';

const DEFAULT_DEVICE_CLAIM_TIMEOUT_MS = 120000;
const MAX_TIMER_MS = 2 ** 31 - 1;

/** The part of the driver that the session claim handler uses. */
export interface SessionClaimDriver {
  readonly sessionId: string | null;
  readonly opts: {readonly udid?: string; readonly deviceClaimTimeout?: number};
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
  private readonly startups = new AsyncLock();
  private readonly waiting = new WeakSet<SessionClaimDriver>();
  private readonly pendingTeardownsByUdid = new Map<string, Map<Promise<void>, string | null>>();
  private readonly subscriptionsBySessionId = new Map<string, IIpcSubscription<SessionUdidIpcMessage>>();

  constructor(private readonly getIpc: IpcProvider) {}

  /** Validate before discovery, which can allocate a temporary simulator. */
  beginClaim(driver: SessionClaimDriver): void {
    const {deviceClaimTimeout: timeout = DEFAULT_DEVICE_CLAIM_TIMEOUT_MS} = driver.opts;
    this.waiting.add(driver);
    if (!Number.isInteger(timeout) || timeout <= 0 || timeout > MAX_TIMER_MS) {
      throw new errors.InvalidArgumentError('appium:deviceClaimTimeout must be an integer from 1 to 2147483647 ms');
    }
  }

  /** A failed waiter must not reset the owner's device or release its WDA connections. */
  ownsDevice(driver: SessionClaimDriver): boolean {
    return !this.waiting.has(driver);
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

  /** Keep the startup lock through settings and MJPEG initialization, but not the active session. */
  async claimSessionUdid(driver: SessionClaimDriver, setup?: () => Promise<void>): Promise<void> {
    const {udid, deviceClaimTimeout: timeout = DEFAULT_DEVICE_CLAIM_TIMEOUT_MS} = driver.opts;
    if (!udid) {
      this.waiting.delete(driver);
      return await setup?.();
    }
    const deadline = performance.now() + timeout;
    const timedOut = new errors.SessionNotCreatedError(
      `Timed out after ${timeout}ms waiting for device '${udid}' to be released`,
    );
    const remaining = () => {
      const ms = Math.ceil(deadline - performance.now());
      if (ms <= 0) {
        throw timedOut;
      }
      return ms;
    };
    try {
      await this.startups.acquire(
        udid.toLowerCase(),
        async () => {
          // Let Appium register the previous session, or let its failed startup enter teardown.
          await nextTurn();
          remaining();
          await this.requestRelease(driver, udid, remaining, timedOut);
          await this.waitForPendingTeardowns(driver, udid, remaining, timedOut);
          // The contention probe can consume the last of the budget even without an owner.
          remaining();
          this.waiting.delete(driver);
          await setup?.();
        },
        {timeout},
      );
    } catch (err) {
      if (err instanceof LockTimeoutError && !this.ownsDevice(driver)) {
        throw timedOut;
      }
      throw err;
    }
  }

  /** Tracks a session teardown, so that a new session on the same device does not start before it is complete. */
  async trackTeardown(driver: SessionClaimDriver, teardown: () => Promise<void>): Promise<void> {
    const udid = driver.opts.udid?.toLowerCase();
    if (!udid) {
      return await teardown();
    }

    const sessionId = driver.sessionId;
    const promise = teardown();
    const tracked = (async () => {
      try {
        await promise;
      } catch {
        // the failure is reported to the caller of trackTeardown()
      }
    })();
    const pending = this.pendingTeardownsByUdid.get(udid) ?? new Map<Promise<void>, string | null>();
    pending.set(tracked, sessionId);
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

  private async waitForPendingTeardowns(
    driver: SessionClaimDriver,
    udid: string,
    remaining: () => number,
    timedOut: Error,
  ): Promise<void> {
    const pending = this.pendingTeardownsByUdid.get(udid.toLowerCase());
    if (!pending?.size) {
      return;
    }
    try {
      await withTimeout(Promise.all(pending.keys()), remaining(), timedOut);
    } catch (err) {
      driver.log.warn(
        `Timed out waiting for sessions [${[...pending.values()].join(', ')}] to finish quitting on udid '${udid}'`,
      );
      throw err;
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

  private async requestRelease(
    driver: SessionClaimDriver,
    udid: string,
    remaining: () => number,
    timedOut: Error,
  ): Promise<void> {
    const ipc = await this.getIpc();
    const sessionId = driver.sessionId;
    if (!ipc || !sessionId) {
      driver.log.debug('Driver-instance IPC or session ID unavailable. Skipping udid publication.');
      return;
    }
    const contending = new Set<string>();
    const released = new Set<string>();
    const subscriptions: IIpcSubscription<SessionUdidIpcMessage>[] = [];
    const ready = Promise.withResolvers<void>();
    let probed = false;
    const checkRelease = () => {
      if (probed && [...contending].every((id) => released.has(id))) {
        ready.resolve();
      }
    };
    try {
      this.listenForClaim(ipc, driver, subscriptions, SessionClaimHandler.CONTENDED_TOPIC, udid, sessionId, (id) =>
        contending.add(id),
      );
      this.listenForClaim(ipc, driver, subscriptions, SessionClaimHandler.RELEASED_TOPIC, udid, sessionId, (id) => {
        released.add(id);
        checkRelease();
      });
      remaining();
      this.subscribeToClaims(driver, ipc, udid, sessionId);
      await ipc.publish<SessionUdidIpcMessage>(SessionClaimHandler.CLAIMED_TOPIC, this.getPublisherId(driver), {
        udid,
        sessionId,
      });
      await delay(SessionClaimHandler.CONTENTION_PROBE_MS);
      if (!contending.size) {
        return;
      }
      probed = true;
      checkRelease();
      await withTimeout(ready.promise, remaining(), timedOut);
      driver.log.debug(
        `Received release confirmation from ${util.pluralize('session', contending.size, true)} for udid '${udid}'`,
      );
    } catch (err) {
      if (err === timedOut) {
        const ids = [...contending].filter((id) => !released.has(id));
        driver.log.warn(`Timed out waiting for sessions [${ids.join(', ')}] to release udid '${udid}'`);
      }
      throw err;
    } finally {
      subscriptions.forEach((sub) => sub.unsubscribe());
    }
  }

  private listenForClaim(
    ipc: IAppiumIpc,
    driver: SessionClaimDriver,
    subscriptions: IIpcSubscription<SessionUdidIpcMessage>[],
    topic: string,
    udid: string,
    sessionId: string,
    onMatch: (id: string) => void,
  ): void {
    const subscription = ipc.subscribe<SessionUdidIpcMessage>(topic, this.getPublisherId(driver));
    subscriptions.push(subscription);
    subscription.on('message', (message) => {
      if (this.isMatchingSessionUdidMessage(message, udid, sessionId)) {
        onMatch(message.data.sessionId);
      }
    });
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
    } catch (err) {
      log.warn(`Could not notify shutdown listeners: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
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
