import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {describe, it, beforeEach, afterEach} from 'node:test';

import type {IAppiumIpc, IpcData, IpcMessage} from '@appium/types';
import {node} from 'appium/support.js';
import sinon from 'sinon';

import {stop as stopWda} from '../../lib/commands/wda/stop.js';
import {XCUITestDriver} from '../../lib/driver.js';
import {
  resetDriverInstanceIpcForTesting,
  SessionClaimHandler,
  sessionClaimHandler,
  setSharedIpcForTesting,
} from '../../lib/session-claim-handler.js';

class MockIpcSubscription extends EventEmitter {
  isActive = true;

  constructor(public topic: string) {
    super();
  }

  unsubscribe(): boolean {
    if (!this.isActive) {
      return false;
    }
    this.isActive = false;
    this.removeAllListeners();
    return true;
  }
}

/* eslint-disable @typescript-eslint/no-unused-vars */
class MockIpc {
  subscriptions: MockIpcSubscription[] = [];
  lastMessages = new Map<string, IpcMessage<IpcData>>();

  subscribe<T extends IpcData>(topic: string, _subscriber: string): MockIpcSubscription {
    const subscription = new MockIpcSubscription(topic);
    this.subscriptions.push(subscription);
    return subscription;
  }

  unsubscribe(_topic: string, _subscriber: string): boolean {
    return false;
  }

  getMessage<T extends IpcData>(topic: string): IpcMessage<T> | undefined {
    return this.lastMessages.get(topic) as IpcMessage<T> | undefined;
  }

  async publish<T extends IpcData>(topic: string, publisher: string, data: T): Promise<void> {
    const message: IpcMessage<T> = {
      publisher,
      timestampMs: Date.now(),
      topic,
      data,
    };
    this.lastMessages.set(topic, message);
    for (const subscription of this.subscriptions) {
      if (subscription.topic === topic) {
        subscription.emit('message', message);
      }
    }
  }
}
/* eslint-enable @typescript-eslint/no-unused-vars */

describe('SessionClaimHandler', function () {
  let sandbox: sinon.SinonSandbox;
  let mockIpc: MockIpc;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    mockIpc = new MockIpc();
    setSharedIpcForTesting(mockIpc as unknown as IAppiumIpc);
  });

  afterEach(function () {
    sandbox.restore();
    resetDriverInstanceIpcForTesting();
  });

  function makeDriver(overrides: Partial<XCUITestDriver> = {}): XCUITestDriver {
    return {
      sessionId: 'new-session',
      opts: {
        udid: 'device-1',
      },
      log: {
        info: sandbox.stub(),
        debug: sandbox.stub(),
        warn: sandbox.stub(),
      },
      eventEmitter: new EventEmitter(),
      deleteSession: sandbox.stub().resolves(),
      ...overrides,
    } as unknown as XCUITestDriver;
  }

  const caps = {
    firstMatch: [{}],
    alwaysMatch: {platformName: 'iOS', 'appium:udid': 'device-1', 'appium:webDriverAgentUrl': 'http://127.0.0.1:8100'},
  };

  function makeStartingDriver() {
    const driver = new XCUITestDriver({} as any, false);
    sandbox.stub(driver as any, 'determineDevice').resolves({device: {}, udid: 'device-1', realDevice: false} as any);
    for (const step of [
      'preparePlatformEnvironment',
      'configureAUT',
      'runReset',
      'setupWda',
      'setupDevice',
      'installAppUnderTest',
      'finalizeSessionStartup',
    ]) {
      sandbox.stub(driver as any, step).resolves();
    }
    sandbox.stub(driver.deviceConnectionsFactory, 'requestConnection').resolves();
    sandbox.stub(driver.deviceConnectionsFactory, 'releaseConnection').resolves();
    return driver;
  }

  it('does not release device connections when merged options fail validation', async function () {
    const driver = makeStartingDriver();
    Object.assign(driver.cliArgs, {otherApps: ['/valid.app', 1]});
    await assert.rejects(
      driver.createSession({...caps, alwaysMatch: {...caps.alwaysMatch, 'appium:otherApps': ['/valid.app']}}),
      /otherApps/,
    );
    sinon.assert.notCalled((driver as any).determineDevice);
    sinon.assert.notCalled(driver.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
    assert.equal(driver.sessionId, null);
  });

  it('finishes startup before the next session replaces it and starts WDA', async function () {
    const first = makeStartingDriver();
    const second = makeStartingDriver();
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    sandbox.stub(first as any, 'setupSessionSettings').callsFake(async () => {
      started.resolve();
      await resume.promise;
    });
    const cleanup = sandbox.spy(first, 'deleteSession');
    const nextSetup = (second as any).preparePlatformEnvironment as sinon.SinonStub;
    const old = first.createSession(caps);
    await started.promise;
    const latest = second.createSession(caps);
    await new Promise((resolve) => setImmediate(resolve));
    sinon.assert.notCalled(cleanup);
    sinon.assert.notCalled(nextSetup);
    resume.resolve();
    const [, [id]] = await Promise.all([old, latest]);
    assert.equal(second.sessionId, id);
    assert.equal(first.sessionId, null);
    sinon.assert.calledOnce(cleanup);
    sinon.assert.callOrder(first.deviceConnectionsFactory.releaseConnection as sinon.SinonStub, nextSetup);
    await second.deleteSession();
  });

  it('tears down an active session only once when two replacements arrive together', async function () {
    const owner = makeStartingDriver();
    await owner.createSession(caps);
    const cleanup = sandbox.spy(owner, 'deleteSession');
    const middle = makeStartingDriver();
    const last = makeStartingDriver();
    await Promise.all([middle.createSession(caps), last.createSession(caps)]);
    await last.deleteSession();
    sinon.assert.calledOnce(cleanup);
    sinon.assert.calledOnce(owner.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
  });

  it('claims an idle device without a fixed probe delay', async function () {
    const driver = makeStartingDriver();
    const clock = sandbox.useFakeTimers({toFake: ['performance']});
    // Simulate the deadline passing on the next timer turn, after synchronous IPC delivery.
    let timer: NodeJS.Timeout | undefined;
    sandbox.stub(mockIpc, 'publish').callsFake(async () => {
      timer = setTimeout(() => clock.tick(15000), 0);
    });
    try {
      await driver.createSession(caps);
      sinon.assert.calledOnce((driver as any).preparePlatformEnvironment);
    } finally {
      clearTimeout(timer);
      await driver.deleteSession();
    }
  });

  it('releases WDA and clears the old session before takeover even if recorder cleanup fails', async function () {
    const owner = makeStartingDriver();
    const next = makeStartingDriver();
    await owner.createSession(caps);
    const stop = sandbox.stub(owner, 'stopWda').resolves();
    owner._recentScreenRecorder = {
      interrupt: sandbox.stub().resolves(true),
      cleanup: sandbox.stub().rejects(new Error('recording cleanup failed')),
    } as any;
    const prepare = (next as any).preparePlatformEnvironment as sinon.SinonStub;
    prepare.callsFake(async () => {
      assert.equal(owner.sessionId, null);
    });
    try {
      await next.createSession(caps);
      sinon.assert.callOrder(stop, owner.deviceConnectionsFactory.releaseConnection as sinon.SinonStub, prepare);
      sinon.assert.calledOnce(stop);
    } finally {
      await next.deleteSession();
    }
  });

  it('logs each cleanup failure and returns both causes to the deleting client', async function () {
    const owner = makeStartingDriver();
    await owner.createSession(caps);
    const warn = sandbox.spy(owner.log, 'warn');
    const recording = new Error('recording cleanup failed');
    const wda = new Error('WDA shutdown failed');
    owner._recentScreenRecorder = {
      interrupt: sandbox.stub().resolves(true),
      cleanup: sandbox.stub().rejects(recording),
    } as any;
    sandbox.stub(owner, 'stopWda').rejects(wda);
    await assert.rejects(owner.deleteSession(), (err) => {
      assert.ok(err instanceof AggregateError);
      assert.deepEqual(err.errors, [recording, wda]);
      return true;
    });
    sinon.assert.calledWithMatch(warn, /recording cleanup failed/);
    sinon.assert.calledWithMatch(warn, /WDA shutdown failed/);
    assert.equal(owner.sessionId, null);
  });

  it('finishes independent services before handoff despite recorder and monitor failures', async function () {
    const owner = makeStartingDriver();
    const next = makeStartingDriver();
    await owner.createSession(caps);
    const audio = sandbox.stub().resolves();
    const stream = sandbox.stub().resolves();
    const system = sandbox.stub().resolves();
    const perf = sandbox.stub().resolves();
    const disable = sandbox.stub(owner, 'disableConditionInducer').resolves();
    owner._recentScreenRecorder = {
      interrupt: sandbox.stub().resolves(true),
      cleanup: sandbox.stub().rejects(new Error('screen cleanup failed')),
    } as any;
    owner._audioRecorder = {interrupt: sandbox.stub().resolves(true), cleanup: audio} as any;
    owner._mediaStreams = new Map([['video', {stop: stream} as any]]);
    owner._networkMonitorSession = {interrupt: sandbox.stub().rejects(new Error('network stop failed'))} as any;
    owner._systemMonitorSession = {interrupt: system} as any;
    owner._perfRecorders = [{stop: sandbox.stub().rejects(new Error('perf stop failed'))}, {stop: perf}] as any;
    owner._conditionInducer = {} as any;
    try {
      await next.createSession(caps);
      sinon.assert.callOrder(audio, stream, system, perf, disable, (next as any).preparePlatformEnvironment);
      assert.equal(owner.sessionId, null);
    } finally {
      await next.deleteSession();
    }
  });

  it('waits for the remaining media streams after one fails to stop', async function () {
    const owner = makeStartingDriver();
    await owner.createSession(caps);
    const events: string[] = [];
    owner._mediaStreams = new Map([
      ['first', {stop: sandbox.stub().rejects(new Error('stream stop failed'))} as any],
      [
        'second',
        {
          stop: async () => {
            await new Promise((resolve) => setImmediate(resolve));
            events.push('stopped');
          },
        } as any,
      ],
    ]);
    await owner.deleteSession();
    events.push('deleted');
    assert.deepEqual(events, ['stopped', 'deleted']);
  });

  it('shares an in-progress teardown between concurrent deletes', async function () {
    const driver = makeStartingDriver();
    await driver.createSession(caps);
    const cleanup = Promise.withResolvers<void>();
    const stop = sandbox.stub(driver, 'stopWda').returns(cleanup.promise);
    const first = driver.deleteSession();
    const second = driver.deleteSession();
    cleanup.resolve();
    await Promise.all([first, second]);
    sinon.assert.calledOnce(stop);
    sinon.assert.calledOnce(driver.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
    assert.equal(driver.sessionId, null);
  });

  it('releases connections and clears the session even if WDA shutdown fails', async function () {
    const owner = makeStartingDriver();
    await owner.createSession(caps);
    const failure = new Error('WDA shutdown failed');
    sandbox.stub(owner, 'stopWda').rejects(failure);
    await assert.rejects(owner.deleteSession(), (error) => error === failure);
    sinon.assert.calledOnce(owner.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
    assert.equal(owner.sessionId, null);
  });

  it('rejects a claim that expires during the probe even without a previous owner', async function () {
    const waiter = makeStartingDriver();
    const clock = sandbox.useFakeTimers({toFake: ['performance']});
    sandbox.stub(mockIpc, 'publish').callsFake(async () => {
      clock.tick(15000);
    });
    await assert.rejects(waiter.createSession(caps), /Timed out after 15000ms/);
    sinon.assert.notCalled((waiter as any).preparePlatformEnvironment);
    sinon.assert.notCalled(waiter.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
    assert.equal(waiter.sessionId, null);
  });

  async function expectClaimTimeout(driver: XCUITestDriver, check?: (err: Error) => boolean) {
    const clock = sandbox.useFakeTimers({toFake: ['performance', 'setTimeout', 'clearTimeout']});
    const pending = assert.rejects(
      driver.createSession(caps),
      (err: Error) => /Timed out after 15000ms/.test(err.message) && (check?.(err) ?? true),
    );
    await new Promise((resolve) => setImmediate(resolve));
    await clock.tickAsync(15000);
    await pending;
  }

  it('removes an expired request without affecting the starting owner', async function () {
    const owner = makeStartingDriver();
    const waiter = makeStartingDriver();
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    sandbox.stub(owner as any, 'setupSessionSettings').callsFake(async () => {
      started.resolve();
      await resume.promise;
    });
    const first = owner.createSession(caps);
    await started.promise;
    try {
      await expectClaimTimeout(waiter);
      sinon.assert.notCalled(waiter.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
      assert.equal(waiter.sessionId, null);
    } finally {
      resume.resolve();
    }
    const [id] = await first;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(owner.sessionId, id);
    sinon.assert.notCalled(owner.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
    await owner.deleteSession();
  });

  it('keeps the old session ID in server logs only when release stalls', async function () {
    const owner = makeDriver({sessionId: 'private-owner-id'});
    const cleanup = Promise.withResolvers<void>();
    owner.deleteSession = sandbox.stub().returns(cleanup.promise);
    await sessionClaimHandler.registerActiveSession(owner);
    const waiter = makeStartingDriver();
    const log = sandbox.spy(waiter.log, 'warn');
    try {
      await expectClaimTimeout(waiter, (err) => !err.message.includes('private-owner-id'));
      sinon.assert.calledWithMatch(log, /private-owner-id/);
      sinon.assert.notCalled(waiter.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
    } finally {
      cleanup.resolve();
      sessionClaimHandler.unregisterActiveSession(owner);
    }
  });

  it('allows retry after a pending teardown finally finishes', async function () {
    const cleanup = Promise.withResolvers<void>();
    const previous = sessionClaimHandler.trackTeardown(makeDriver(), () => cleanup.promise);
    const waiter = makeStartingDriver();
    try {
      await expectClaimTimeout(waiter);
      sinon.assert.notCalled((waiter as any).preparePlatformEnvironment);
    } finally {
      cleanup.resolve();
      await previous;
    }
    const next = makeStartingDriver();
    await next.createSession(caps);
    await next.deleteSession();
  });

  it('shares 15 seconds across startup and cleanup of the previous session', async function () {
    const owner = makeStartingDriver();
    const waiter = makeStartingDriver();
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const cleaning = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    sandbox.stub(owner as any, 'setupSessionSettings').callsFake(async () => {
      started.resolve();
      await resume.promise;
    });
    (owner.deviceConnectionsFactory.releaseConnection as sinon.SinonStub).callsFake(async () => {
      cleaning.resolve();
      await finish.promise;
    });
    const first = owner.createSession(caps);
    await started.promise;
    const clock = sandbox.useFakeTimers({toFake: ['performance', 'setTimeout', 'clearTimeout']});
    let expired = false;
    const rejected = assert.rejects(waiter.createSession(caps), /Timed out after 15000ms/).then(() => {
      expired = true;
    });
    try {
      await new Promise((resolve) => setImmediate(resolve));
      await clock.tickAsync(10000);
      resume.resolve();
      await first;
      await cleaning.promise;
      await clock.tickAsync(4999);
      assert.equal(expired, false);
      await clock.tickAsync(1);
      assert.equal(expired, true);
      await rejected;
      sinon.assert.notCalled((waiter as any).preparePlatformEnvironment);
    } finally {
      resume.resolve();
      finish.resolve();
      await owner.deleteSession();
    }
  });

  it('removes a temporary simulator created before a failed claim', async function () {
    const waiter = makeStartingDriver();
    const remove = sandbox.stub().resolves();
    (waiter as any).determineDevice.callsFake(async () => {
      waiter.lifecycleData.createSim = true;
      return {device: {delete: remove}, udid: 'fresh', realDevice: false};
    });
    sandbox.stub(waiter, 'isSimulator').returns(true);
    sandbox.stub(mockIpc, 'publish').rejects(new Error('claim failed'));
    await assert.rejects(waiter.createSession(caps), /claim failed/);
    sinon.assert.calledOnce(remove);
    sinon.assert.notCalled(waiter.deviceConnectionsFactory.releaseConnection as sinon.SinonStub);
  });

  it('deletes the owner before confirming release even if a shutdown listener throws', async function () {
    const owner = makeDriver({sessionId: 'owner'});
    owner.eventEmitter.once('onUnexpectedShutdown', () => {
      throw new Error('listener failed');
    });
    await sessionClaimHandler.registerActiveSession(owner);
    const publish = sandbox.spy(mockIpc, 'publish');
    await sessionClaimHandler.claimSessionUdid(makeDriver());
    sinon.assert.calledOnce(owner.deleteSession as sinon.SinonStub);
    const release = publish.getCalls().find((call) => call.args[0] === SessionClaimHandler.RELEASED_TOPIC);
    assert.ok(release && (owner.deleteSession as sinon.SinonStub).firstCall.calledBefore(release));
  });

  it('should terminate an existing session when another session publishes the same udid', async function () {
    const oldDriver = makeDriver({
      sessionId: 'old-session',
      opts: {udid: 'device-1'} as any,
    });
    oldDriver.deleteSession = sandbox.stub().callsFake(async () => {
      sessionClaimHandler.unregisterActiveSession(oldDriver);
    });
    await sessionClaimHandler.registerActiveSession(oldDriver);
    await sessionClaimHandler.claimSessionUdid(oldDriver);

    const newDriver = makeDriver();
    await sessionClaimHandler.registerActiveSession(newDriver);
    await sessionClaimHandler.claimSessionUdid(newDriver);

    assert.strictEqual((oldDriver.deleteSession as sinon.SinonStub).calledOnce, true);
    assert.strictEqual((oldDriver.log.warn as sinon.SinonStub).calledWithMatch(/highly discouraged/), true);
    assert.strictEqual((newDriver.deleteSession as sinon.SinonStub).called, false);
    assert.deepStrictEqual(mockIpc.getMessage(SessionClaimHandler.RELEASED_TOPIC)?.data, {
      udid: 'device-1',
      sessionId: 'old-session',
    });
    assert.strictEqual(
      (newDriver.log.debug as sinon.SinonStub).calledWithMatch(/Received release confirmation from 1 session for udid/),
      true,
    );
  });

  it('should detect contention when udids differ only by letter case', async function () {
    const oldDriver = makeDriver({
      sessionId: 'old-session',
      opts: {udid: 'DEVICE-1'} as any,
    });
    oldDriver.deleteSession = sandbox.stub().callsFake(async () => {
      sessionClaimHandler.unregisterActiveSession(oldDriver);
    });
    await sessionClaimHandler.registerActiveSession(oldDriver);
    await sessionClaimHandler.claimSessionUdid(oldDriver);

    const newDriver = makeDriver({opts: {udid: 'device-1'} as any});
    await sessionClaimHandler.registerActiveSession(newDriver);
    await sessionClaimHandler.claimSessionUdid(newDriver);

    assert.strictEqual((oldDriver.deleteSession as sinon.SinonStub).calledOnce, true);
  });

  it('should not wait for release confirmation when no session contends for the udid', async function () {
    const newDriver = makeDriver();
    const startMs = Date.now();

    await sessionClaimHandler.registerActiveSession(newDriver);
    await sessionClaimHandler.claimSessionUdid(newDriver);

    assert.ok(Date.now() - startMs < 200);
  });

  it('should wait for all contending sessions to release the udid', async function () {
    const oldDrivers = await Promise.all(
      ['old-session-1', 'old-session-2'].map(async (sessionId) => {
        const oldDriver = makeDriver({
          sessionId,
          opts: {udid: 'device-1'} as any,
        });
        oldDriver.deleteSession = sandbox.stub().callsFake(async () => {
          sessionClaimHandler.unregisterActiveSession(oldDriver);
        });
        await sessionClaimHandler.registerActiveSession(oldDriver);
        return oldDriver;
      }),
    );

    const newDriver = makeDriver({sessionId: 'new-session'});
    await sessionClaimHandler.registerActiveSession(newDriver);
    await sessionClaimHandler.claimSessionUdid(newDriver);

    for (const oldDriver of oldDrivers) {
      assert.strictEqual((oldDriver.deleteSession as sinon.SinonStub).calledOnce, true);
    }
    assert.strictEqual(
      (newDriver.log.debug as sinon.SinonStub).calledWithMatch(
        /Received release confirmation from 2 sessions for udid/,
      ),
      true,
    );
  });

  it('should publish a contended message before terminating an obsolete session', async function () {
    const callOrder: string[] = [];
    const publish = sandbox.spy(mockIpc, 'publish');
    const oldDriver = makeDriver({
      sessionId: 'old-session',
      opts: {udid: 'device-1'} as any,
    });
    oldDriver.deleteSession = sandbox.stub().callsFake(async () => {
      callOrder.push('deleteSession');
      sessionClaimHandler.unregisterActiveSession(oldDriver);
    });
    await sessionClaimHandler.registerActiveSession(oldDriver);

    const newDriver = makeDriver();
    await sessionClaimHandler.registerActiveSession(newDriver);
    await sessionClaimHandler.claimSessionUdid(newDriver);

    const contendedCallIndex = publish
      .getCalls()
      .findIndex((call) => call.args[0] === SessionClaimHandler.CONTENDED_TOPIC);
    assert.ok(contendedCallIndex > -1);
    assert.deepStrictEqual(callOrder, ['deleteSession']);
    assert.ok(
      contendedCallIndex < publish.getCalls().findIndex((call) => call.args[0] === SessionClaimHandler.RELEASED_TOPIC),
    );
  });

  it('should publish the session udid on the shared driver IPC topic', async function () {
    const publish = sandbox.spy(mockIpc, 'publish');
    const newDriver = makeDriver();

    await sessionClaimHandler.registerActiveSession(newDriver);
    publish.resetHistory();
    await sessionClaimHandler.claimSessionUdid(newDriver);

    assert.deepStrictEqual(publish.firstCall.args, [
      SessionClaimHandler.CLAIMED_TOPIC,
      node.getObjectId(newDriver),
      {
        udid: 'device-1',
        sessionId: 'new-session',
      },
    ]);
  });

  it('should notify the server and still send the WDA session DELETE before confirming the release', async function () {
    const events: string[] = [];
    const oldDriver = new XCUITestDriver({} as any);
    oldDriver.sessionId = 'old-session';
    (oldDriver.opts as any).udid = 'device-1';
    oldDriver._wda = {
      fullyStarted: true,
      jwproxy: {
        command: async (url: string, method: string) => {
          events.push(`wda:${method} ${url}`);
          await Promise.resolve();
          events.push('delete-completed');
        },
      },
      canSkipXcodebuild: false,
      releaseProxies: () => events.push('proxies-released'),
      webDriverAgentUrl: 'http://localhost:8100',
    } as any;
    oldDriver.onUnexpectedShutdown(() => events.push('server-notified'));
    // the real proxyCommand() and stop() implementations, as used by deleteSession()
    oldDriver.deleteSession = async () => {
      await stopWda.call(oldDriver);
      sessionClaimHandler.unregisterActiveSession(oldDriver);
    };
    const publish = mockIpc.publish.bind(mockIpc);
    sandbox.stub(mockIpc, 'publish').callsFake(async (topic: string, publisher: string, data: any) => {
      if (topic === SessionClaimHandler.RELEASED_TOPIC) {
        events.push('released');
      }
      await publish(topic, publisher, data);
    });
    await sessionClaimHandler.registerActiveSession(oldDriver);

    const newDriver = makeDriver();
    await sessionClaimHandler.registerActiveSession(newDriver);
    await sessionClaimHandler.claimSessionUdid(newDriver);

    assert.deepStrictEqual(events, [
      'server-notified',
      'wda:DELETE /session/old-session',
      'delete-completed',
      'proxies-released',
      'released',
    ]);
  });

  it('should wait for a session on the same device that is still quitting', async function () {
    const events: string[] = [];
    const oldDriver = makeDriver({sessionId: 'old-session', opts: {udid: 'DEVICE-1'} as any});
    const teardown = sessionClaimHandler.trackTeardown(oldDriver, async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      events.push('old-quit');
    });

    const newDriver = makeDriver();
    await sessionClaimHandler.registerActiveSession(newDriver);
    await sessionClaimHandler.claimSessionUdid(newDriver);
    events.push('claimed');
    await teardown;

    assert.deepStrictEqual(events, ['old-quit', 'claimed']);
  });

  it('should not wait for a session quitting on another device', async function () {
    const otherDriver = makeDriver({sessionId: 'other-session', opts: {udid: 'device-2'} as any});
    let finishTeardown!: () => void;
    const teardown = sessionClaimHandler.trackTeardown(
      otherDriver,
      () => new Promise<void>((resolve) => (finishTeardown = resolve)),
    );

    const newDriver = makeDriver();
    await sessionClaimHandler.registerActiveSession(newDriver);
    await sessionClaimHandler.claimSessionUdid(newDriver);
    finishTeardown();
    await teardown;
  });

  it('should ignore udid publications from the same session', async function () {
    const driver = makeDriver({sessionId: 'session-1'});
    await sessionClaimHandler.registerActiveSession(driver);
    await sessionClaimHandler.claimSessionUdid(driver);

    assert.strictEqual((driver.deleteSession as sinon.SinonStub).called, false);
  });

  it('should unregister IPC subscriptions on session cleanup', async function () {
    const driver = makeDriver({sessionId: 'session-1'});
    await sessionClaimHandler.registerActiveSession(driver);
    assert.strictEqual(mockIpc.subscriptions.length, 1);
    assert.strictEqual(mockIpc.subscriptions[0].isActive, true);

    sessionClaimHandler.unregisterActiveSession(driver);
    assert.strictEqual(mockIpc.subscriptions[0].isActive, false);
  });

  it('should unsubscribe contention listeners when claim publication fails', async function () {
    sandbox.stub(mockIpc, 'publish').rejects(new Error('publish failed'));
    const newDriver = makeDriver();

    await sessionClaimHandler.registerActiveSession(newDriver);
    const activeSubscriptionsBeforeClaim = mockIpc.subscriptions.filter((subscription) => subscription.isActive).length;

    await assert.rejects(sessionClaimHandler.claimSessionUdid(newDriver), /publish failed/);

    assert.strictEqual(
      mockIpc.subscriptions.filter((subscription) => subscription.isActive).length,
      activeSubscriptionsBeforeClaim,
    );
  });
});
