import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {describe, it} from 'node:test';

import {RemoteDebugger} from 'appium-remote-debugger';

import {BIDI_EVENT_NAME, LOG_ENTRY_ADDED_EVENT} from '../../../lib/commands/bidi/constants.js';
import {getLogWebviewContextName} from '../../../lib/commands/bidi/helpers.js';
import {assignBiDiLogListener} from '../../../lib/commands/bidi/log-listener.js';
import type {LogEntryAddedEvent} from '../../../lib/commands/bidi/types.js';
import type {IOSPerformanceLog} from '../../../lib/device/log/ios-performance-log.js';
import {SafariConsoleLog} from '../../../lib/device/log/safari-console-log.js';
import {SafariNetworkLog} from '../../../lib/device/log/safari-network-log.js';
import {XCUITestDriver} from '../../../lib/driver.js';
import {AtomsBackend} from '../../../lib/web-execution/atoms-backend.js';
import {AutomationSessionBackend} from '../../../lib/web-execution/automation-session-backend.js';

describe('context', function () {
  describe('_webExecutionBackend', function () {
    it('returns an AtomsBackend when there is no remote debugger connection', function () {
      const driver = new XCUITestDriver({} as any);
      driver._remote = null;
      assert.strictEqual(driver._webExecutionBackend instanceof AtomsBackend, true);
    });

    it('returns an AtomsBackend when no automation session has been started', function () {
      const driver = new XCUITestDriver({} as any);
      driver._remote = {automationSession: {isStarted: false}} as any;
      assert.strictEqual(driver._webExecutionBackend instanceof AtomsBackend, true);
    });

    it('returns an AutomationSessionBackend once an automation session has started', function () {
      const driver = new XCUITestDriver({} as any);
      const fakeSession = {isStarted: true};
      driver._remote = {automationSession: fakeSession} as any;
      assert.strictEqual(driver._webExecutionBackend instanceof AutomationSessionBackend, true);
    });

    it('routes through the automation-session backend even when curContext is native', function () {
      // Session lifecycle is independent of curContext: switching to native does not
      // implicitly stop it, and the getter does not gate on isWebContext() itself.
      const driver = new XCUITestDriver({} as any);
      driver.curContext = null;
      driver._remote = {automationSession: {isStarted: true}} as any;
      assert.strictEqual(driver._webExecutionBackend instanceof AutomationSessionBackend, true);
    });

    it('constructs a fresh backend instance on every access rather than caching one on the driver', function () {
      // Backends are stateless wrappers; not caching them avoids the driver holding a
      // permanent reference back to itself through a cached backend field.
      const driver = new XCUITestDriver({} as any);
      driver._remote = null;
      assert.notStrictEqual(driver._webExecutionBackend, driver._webExecutionBackend);
    });

    it('re-evaluates on every access, resuming the automation-session backend after a native detour', function () {
      const driver = new XCUITestDriver({} as any);
      const fakeSession = {isStarted: true};
      driver._remote = {automationSession: fakeSession} as any;
      assert.strictEqual(driver._webExecutionBackend instanceof AutomationSessionBackend, true);

      fakeSession.isStarted = false;
      assert.strictEqual(driver._webExecutionBackend instanceof AtomsBackend, true);

      fakeSession.isStarted = true;
      assert.strictEqual(driver._webExecutionBackend instanceof AutomationSessionBackend, true);
    });
  });

  describe('setContext', function () {
    for (const method of [
      'Network.requestWillBeSent',
      'Network.responseReceived',
      'Network.loadingFinished',
      'Network.loadingFailed',
      'Network.dataReceived',
    ]) {
      const monitored = method !== 'Network.dataReceived';
      it(`${monitored ? 'records and broadcasts' : 'ignores'} ${method} through the network listener`, async function () {
        const driver = new XCUITestDriver({} as any);
        driver.curContext = null;
        driver.contexts = ['5191.1'];
        const networkEvents = new EventEmitter();
        driver._remote = {
          selectPage: async () => {},
          startNetwork: (listener: Parameters<RemoteDebugger['startNetwork']>[0]) => {
            networkEvents.on('NetworkEvent', listener);
          },
          stopNetwork: () => {
            networkEvents.removeAllListeners('NetworkEvent');
          },
        } as any;
        const networkLog = new SafariNetworkLog({showLogs: false, log: driver.log});
        driver.logs.safariNetwork = assignBiDiLogListener(driver, networkLog, {
          type: 'safariNetwork',
        })[0];
        driver.bidiEventSubs = {[LOG_ENTRY_ADDED_EVENT]: ['']};
        const bidiEvents: LogEntryAddedEvent[] = [];
        driver.eventEmitter.on(BIDI_EVENT_NAME, (event: LogEntryAddedEvent) => {
          if (event.method === LOG_ENTRY_ADDED_EVENT) {
            bidiEvents.push(event);
          }
        });

        await driver.setContext('WEBVIEW_5191.1');
        assert.strictEqual(networkEvents.listenerCount('NetworkEvent'), 1);
        const entry = {requestId: 'request-1', timestamp: 42};
        // The remote debugger supplies the original method as the third argument.
        networkEvents.emit('NetworkEvent', undefined, entry, method);

        const expected = monitored ? [{method, event: entry}] : [];
        const logs = await driver.extractLogs('safariNetwork', driver.logs);
        assert.deepStrictEqual(
          logs.map((log: {message: string}) => JSON.parse(log.message)),
          expected,
        );
        assert.deepStrictEqual(
          bidiEvents.map(({params}) => JSON.parse(params.text)),
          expected,
        );
        for (const {params} of bidiEvents) {
          assert.strictEqual(params.type, 'safariNetwork');
        }
      });
    }

    describe('repeated webview switches', function () {
      /**
       * Builds a driver wired to a real RemoteDebugger whose RPC client is a bare
       * EventEmitter, so the real startConsole/startNetwork/startTimeline listener
       * bookkeeping runs and listener counts can be inspected directly.
       */
      function buildDriver() {
        const driver = new XCUITestDriver({} as any);
        driver.curContext = null;
        driver.contexts = ['5191.1', '5191.2'];
        driver.opts.enablePerformanceLogging = true;

        const rpcClient = Object.assign(new EventEmitter(), {
          isConnected: true,
          selectPage: async () => {},
          send: async () => {},
        });
        const remote = new RemoteDebugger({log: driver.log} as any);
        (remote as any)._rpcClient = rpcClient;
        driver._remote = remote;

        driver.logs.safariConsole = assignBiDiLogListener(
          driver,
          new SafariConsoleLog({showLogs: false, log: driver.log}),
          {type: 'safariConsole', context: () => getLogWebviewContextName(driver)},
        )[0];
        driver.logs.safariNetwork = assignBiDiLogListener(
          driver,
          new SafariNetworkLog({showLogs: false, log: driver.log}),
          {type: 'safariNetwork', context: () => getLogWebviewContextName(driver)},
        )[0];

        driver.bidiEventSubs = {[LOG_ENTRY_ADDED_EVENT]: ['']};
        const bidiEvents: LogEntryAddedEvent[] = [];
        driver.eventEmitter.on(BIDI_EVENT_NAME, (event: LogEntryAddedEvent) => {
          if (event.method === LOG_ENTRY_ADDED_EVENT) {
            bidiEvents.push(event);
          }
        });
        return {driver, rpcClient, bidiEvents};
      }

      const consoleEntry = {
        source: 'console-api',
        level: 'log',
        text: 'hello',
        type: 'log',
        line: 1,
        column: 1,
        repeatCount: 1,
      };
      const networkEntry = {requestId: 'request-1', timestamp: 42};
      const timelineEntry = {record: {type: 'EventDispatch'}};

      it('registers exactly one remote debugger listener per log type', async function () {
        const {driver, rpcClient} = buildDriver();

        await driver.setContext('WEBVIEW_5191.1');
        await driver.setContext('NATIVE_APP');
        await driver.setContext('WEBVIEW_5191.2');

        assert.strictEqual(rpcClient.listenerCount('Console.messageAdded'), 1);
        assert.strictEqual(rpcClient.listenerCount('Console.messageRepeatCountUpdated'), 1);
        assert.strictEqual(rpcClient.listenerCount('NetworkEvent'), 1);
        assert.strictEqual(rpcClient.listenerCount('Timeline.eventRecorded'), 1);
      });

      it('stops the previous performance log before starting a new one', async function () {
        const {driver} = buildDriver();

        await driver.setContext('WEBVIEW_5191.1');
        const firstPerformanceLog = driver.logs.performance as IOSPerformanceLog;
        assert.strictEqual(firstPerformanceLog.isCapturing, true);

        await driver.setContext('WEBVIEW_5191.2');
        assert.notStrictEqual(driver.logs.performance, firstPerformanceLog);
        assert.strictEqual(firstPerformanceLog.isCapturing, false);
        assert.strictEqual(firstPerformanceLog.listenerCount('output'), 0);
      });

      it('records each remote debugger event once after switching webviews', async function () {
        const {driver, rpcClient, bidiEvents} = buildDriver();

        await driver.setContext('WEBVIEW_5191.1');
        await driver.setContext('NATIVE_APP');
        await driver.setContext('WEBVIEW_5191.2');

        rpcClient.emit('Console.messageAdded', undefined, consoleEntry);
        rpcClient.emit('NetworkEvent', undefined, networkEntry, 'Network.requestWillBeSent');
        rpcClient.emit('Timeline.eventRecorded', timelineEntry);

        const consoleLogs = await driver.extractLogs('safariConsole', driver.logs);
        const networkLogs = await driver.extractLogs('safariNetwork', driver.logs);
        const performanceLogs = await driver.extractLogs('performance', driver.logs);
        assert.strictEqual(consoleLogs.length, 1, 'safariConsole entries');
        assert.strictEqual(networkLogs.length, 1, 'safariNetwork entries');
        assert.strictEqual(performanceLogs.length, 1, 'performance entries');

        const byType = (type: string) => bidiEvents.filter(({params}) => params.type === type);
        assert.strictEqual(byType('safariConsole').length, 1, 'safariConsole BiDi events');
        assert.strictEqual(byType('safariNetwork').length, 1, 'safariNetwork BiDi events');
        assert.strictEqual(byType('performance').length, 1, 'performance BiDi events');
        assert.deepStrictEqual(
          byType('performance').map(({params}) => params.source.context),
          ['WEBVIEW_5191.2'],
        );
      });

      it('scopes webview log events to the public id of the current webview', async function () {
        const {driver, rpcClient, bidiEvents} = buildDriver();
        driver.bidiEventSubs = {[LOG_ENTRY_ADDED_EVENT]: ['WEBVIEW_5191.1']};

        await driver.setContext('WEBVIEW_5191.1');
        rpcClient.emit('Console.messageAdded', undefined, consoleEntry);
        rpcClient.emit('NetworkEvent', undefined, networkEntry, 'Network.requestWillBeSent');
        rpcClient.emit('Timeline.eventRecorded', timelineEntry);
        assert.deepStrictEqual(
          bidiEvents.map(({params}) => [params.type, params.source.context]),
          [
            ['safariConsole', 'WEBVIEW_5191.1'],
            ['safariNetwork', 'WEBVIEW_5191.1'],
            ['performance', 'WEBVIEW_5191.1'],
          ],
        );

        await driver.setContext('WEBVIEW_5191.2');
        rpcClient.emit('Console.messageAdded', undefined, consoleEntry);
        rpcClient.emit('NetworkEvent', undefined, networkEntry, 'Network.requestWillBeSent');
        rpcClient.emit('Timeline.eventRecorded', timelineEntry);
        assert.strictEqual(bidiEvents.length, 3);
      });

      it('attributes logs emitted while a webview is being selected to that webview', async function () {
        const {driver, rpcClient, bidiEvents} = buildDriver();
        driver.bidiEventSubs = {[LOG_ENTRY_ADDED_EVENT]: ['WEBVIEW_5191.2']};

        await driver.setContext('WEBVIEW_5191.1');
        rpcClient.selectPage = async () => {
          rpcClient.emit('Console.messageAdded', undefined, consoleEntry);
        };
        await driver.setContext('WEBVIEW_5191.2');

        assert.deepStrictEqual(
          bidiEvents.map(({params}) => [params.type, params.source.context]),
          [['safariConsole', 'WEBVIEW_5191.2']],
        );
      });

      it('attributes performance logs to the page selected by an automatic page change', async function () {
        const {driver, rpcClient, bidiEvents} = buildDriver();
        driver.bidiEventSubs = {[LOG_ENTRY_ADDED_EVENT]: ['WEBVIEW_5191.3']};

        await driver.setContext('WEBVIEW_5191.1');
        await driver.onPageChange({
          appIdKey: '5191',
          pageArray: [
            {id: 1, url: 'http://a.example', isKey: false},
            {id: 3, url: 'http://b.example', isKey: true},
          ],
        });
        rpcClient.emit('Timeline.eventRecorded', timelineEntry);

        assert.strictEqual(driver.curContext, '5191.3');
        assert.deepStrictEqual(
          bidiEvents.map(({params}) => [params.type, params.source.context]),
          [['performance', 'WEBVIEW_5191.3']],
        );
      });

      it('restores the log webview if selecting a webview fails', async function () {
        const {driver, rpcClient, bidiEvents} = buildDriver();
        driver.bidiEventSubs = {[LOG_ENTRY_ADDED_EVENT]: ['WEBVIEW_5191.1']};

        await driver.setContext('WEBVIEW_5191.1');
        rpcClient.selectPage = async () => {
          throw new Error('boom');
        };
        await assert.rejects(driver.setContext('WEBVIEW_5191.2'), /boom/);
        rpcClient.emit('Console.messageAdded', undefined, consoleEntry);

        assert.deepStrictEqual(
          bidiEvents.map(({params}) => params.source.context),
          ['WEBVIEW_5191.1'],
        );
      });

      it('keeps reporting webview logs in their webview after a switch to the native context', async function () {
        const {driver, rpcClient, bidiEvents} = buildDriver();
        driver.bidiEventSubs = {[LOG_ENTRY_ADDED_EVENT]: ['WEBVIEW_5191.1']};

        await driver.setContext('WEBVIEW_5191.1');
        await driver.setContext('NATIVE_APP');
        rpcClient.emit('Console.messageAdded', undefined, consoleEntry);
        rpcClient.emit('NetworkEvent', undefined, networkEntry, 'Network.requestWillBeSent');

        assert.deepStrictEqual(
          bidiEvents.map(({params}) => [params.type, params.source.context]),
          [
            ['safariConsole', 'WEBVIEW_5191.1'],
            ['safariNetwork', 'WEBVIEW_5191.1'],
          ],
        );
      });
    });
  });

  describe('onPageChange', function () {
    describe('Safari extension pages', function () {
      const appIdKey = '5191';
      const parent = {id: 1, url: 'https://example.test/', isKey: true};
      const popup = {id: 2, url: 'about:blank', isKey: false};
      const extension = {id: 3, url: 'safari-web-extension://ext.test/background.html', isKey: false};

      function setup() {
        const driver = new XCUITestDriver({} as any);
        driver.safari = true;
        driver.curContext = '5191.1';
        driver.contexts = ['5191.1'];
        const selected: number[] = [];
        driver._remote = {
          isConnected: true,
          selectPage: async (_app: string, id: number) => selected.push(id),
        } as any;
        return {driver, selected};
      }

      it('keeps extension pages available for explicit selection without switching to them', async function () {
        const {driver, selected} = setup();
        await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
        assert.equal(driver.curContext, '5191.1');
        assert.deepEqual(selected, []);

        await driver.setContext('WEBVIEW_5191.3');
        await driver.onPageChange({appIdKey, pageArray: [parent, {...extension, isKey: true}]});
        assert.equal(driver.curContext, '5191.3');
        assert.deepEqual(selected, [3]);
      });

      it('selects the last new tab even when a background page follows a blank popup', async function () {
        const {driver, selected} = setup();
        const tab = {id: 4, url: 'https://example.test/tab', isKey: false};
        await driver.onPageChange({appIdKey, pageArray: [parent, tab, popup, extension]});
        await driver.onPageChange({
          appIdKey,
          pageArray: [parent, tab, {...popup, url: 'https://example.test/popup'}, extension],
        });
        assert.deepEqual(selected, [2]);
      });

      const twoBlanks = {appIdKey, pageArray: [parent, popup, {...extension, url: 'about:blank'}]};

      const recognized = {...extension, url: 'about:blank', matchesKnownExtensionName: true};
      const unconfirmed = {...extension, url: 'about:blank', hasUnconfirmedInspectorName: true};

      it('keeps the opener while a lone new Inspector name resolves to an extension', async function () {
        const {driver, selected} = setup();
        const initial = driver.onPageChange({appIdKey, pageArray: [parent, unconfirmed]});
        assert.ok(driver._pendingSafariPages);
        assert.deepEqual(selected, []);
        await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
        await initial;
        assert.deepEqual(selected, []);
        assert.equal(driver.curContext, '5191.1');
        assert.equal(driver._pendingSafariPages, undefined);
      });

      it('selects a lone blank immediately without a hint, outside Safari or after the opener closes', async function () {
        for (const mode of ['no hint', 'embedded', 'closed']) {
          const {driver, selected} = setup();
          driver.safari = mode !== 'embedded';
          const blank = mode === 'no hint' ? popup : unconfirmed;
          const initial = driver.onPageChange({appIdKey, pageArray: mode === 'closed' ? [blank] : [parent, blank]});
          assert.deepEqual(selected, [blank.id]);
          assert.equal(driver._pendingSafariPages, undefined);
          await initial;
        }
      });

      it('does not rank multiple new blanks by an unconfirmed name', async function () {
        const {driver, selected} = setup();
        const initial = driver.onPageChange({appIdKey, pageArray: [parent, popup, unconfirmed]});
        assert.deepEqual(selected, []);
        assert.ok(driver._pendingSafariPages);
        await driver.onPageChange({appIdKey, pageArray: [parent, popup, extension]});
        assert.deepEqual(selected, [2]);
        await initial;
      });

      it('respects explicit selection of an unconfirmed page while waiting', async function () {
        const {driver, selected} = setup();
        const initial = driver.onPageChange({appIdKey, pageArray: [parent, unconfirmed]});
        assert.deepEqual(selected, []);
        await driver.setContext('WEBVIEW_5191.3');
        await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
        await initial;
        assert.deepEqual(selected, [3]);
        assert.equal(driver.curContext, '5191.3');
      });

      it('selects the sole other tab on the first listing regardless of blank page order', async function () {
        for (const tabs of [
          [popup, recognized],
          [recognized, popup],
          [popup, recognized, {...recognized, id: 4}],
        ]) {
          const {driver, selected} = setup();
          const initial = driver.onPageChange({appIdKey, pageArray: [parent, ...tabs]});
          assert.deepEqual(selected, [2]);
          assert.equal(driver._pendingSafariPages, undefined);
          await initial;
          await driver.onPageChange({appIdKey, pageArray: [parent, popup, extension]});
          assert.deepEqual(selected, [2]);
          assert.equal(driver.curContext, '5191.2');
        }
      });

      it('still allows explicitly selecting a recognized blank page', async function () {
        const {driver, selected} = setup();
        await driver.onPageChange({appIdKey, pageArray: [parent, popup, recognized]});
        await driver.setContext('WEBVIEW_5191.3');
        await driver.onPageChange({appIdKey, pageArray: [parent, popup, extension]});
        assert.deepEqual(selected, [2, 3]);
        assert.equal(driver.curContext, '5191.3');
      });

      it('keeps the grace period if zero or multiple unrecognized candidates remain', async function () {
        for (const tabs of [
          [popup, {...popup, id: 4}, recognized],
          [{...recognized, id: 2}, recognized],
        ]) {
          const {driver, selected} = setup();
          const initial = driver.onPageChange({appIdKey, pageArray: [parent, ...tabs]});
          assert.deepEqual(selected, []);
          assert.ok(driver._pendingSafariPages);
          await driver.onPageChange({appIdKey, pageArray: [parent, popup, extension]});
          await initial;
          assert.deepEqual(selected, [2]);
        }
      });

      it('keeps the opener when only known background pages appear on activation', async function () {
        for (const tabs of [[recognized], [{...extension, id: 4}, recognized], [recognized, {...recognized, id: 4}]]) {
          const {driver, selected} = setup();
          const initial = driver.onPageChange({appIdKey, pageArray: [parent, ...tabs]});
          assert.deepEqual(selected, []);
          assert.equal(driver.curContext, '5191.1');
          assert.ok(driver._pendingSafariPages);
          await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
          await initial;
          assert.deepEqual(selected, []);
          assert.equal(driver._pendingSafariPages, undefined);
        }
      });

      for (const [kind, blank] of Object.entries({recognized, unconfirmed})) {
        it(`selects a ${kind} blank as soon as it resolves to an ordinary tab`, async function () {
          const {driver, selected} = setup();
          const initial = driver.onPageChange({appIdKey, pageArray: [parent, blank]});
          assert.deepEqual(selected, []);
          await driver.onPageChange({appIdKey, pageArray: [parent, {...extension, url: 'https://example.test/tab'}]});
          assert.deepEqual(selected, [3]);
          await initial;
          assert.deepEqual(selected, [3]);
        });

        it(`uses the original deadline for a ${kind} blank that stays blank`, async function () {
          const {driver, selected} = setup();
          const listing = {appIdKey, pageArray: [parent, blank]};
          const initial = driver.onPageChange(listing);
          const deadline = driver._pendingSafariPages?.deadline;
          assert.ok(deadline);
          const update = driver.onPageChange({appIdKey, pageArray: [parent, recognized]});
          assert.equal(driver._pendingSafariPages?.deadline, deadline);
          assert.deepEqual(selected, []);
          await Promise.all([initial, update]);
          assert.deepEqual(selected, [3]);
          await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
          assert.deepEqual(selected, [3, 1]);
        });
      }

      it('respects an explicit choice of the only recognized blank page', async function () {
        const {driver, selected} = setup();
        const initial = driver.onPageChange({appIdKey, pageArray: [parent, recognized]});
        assert.deepEqual(selected, []);
        await driver.setContext('WEBVIEW_5191.3');
        await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
        await initial;
        assert.deepEqual(selected, [3]);
        assert.equal(driver.curContext, '5191.3');
      });

      it('falls back to a surviving tab when the opener closes during the wait', async function () {
        const {driver, selected} = setup();
        driver.contexts.push('5191.2');
        const initial = driver.onPageChange({appIdKey, pageArray: [parent, popup, recognized]});
        await driver.onPageChange({appIdKey, pageArray: [popup, {...recognized, isKey: true}]});
        await initial;
        assert.deepEqual(selected, [2]);
      });

      it('ignores name hints outside Safari', async function () {
        const {driver, selected} = setup();
        driver.safari = false;
        await driver.onPageChange({appIdKey, pageArray: [parent, popup, recognized]});
        assert.deepEqual(selected, [3]);
      });

      it('can correct a provisional choice if the other tab becomes an extension', async function () {
        const {driver, selected} = setup();
        await driver.onPageChange({appIdKey, pageArray: [parent, popup, recognized]});
        await driver.onPageChange({appIdKey, pageArray: [parent, {...extension, id: 2}, extension]});
        assert.deepEqual(selected, [2, 1]);
      });

      it('resolves simultaneous blank pages without connecting to the extension first', async function () {
        const {driver, selected} = setup();
        const initial = driver.onPageChange(twoBlanks);
        assert.deepEqual(selected, []);
        await driver.onPageChange({appIdKey, pageArray: [parent, popup, extension]});
        await initial;
        assert.deepEqual(selected, [2]);
      });

      it('retains the last new page when both pages stay blank', async function () {
        const {driver, selected} = setup();
        await Promise.all([driver.onPageChange(twoBlanks), driver.onPageChange(twoBlanks)]);
        assert.deepEqual(selected, [3]);
        await driver.onPageChange({appIdKey, pageArray: [parent, popup, extension]});
        assert.deepEqual(selected, [3, 2]);
        assert.equal(driver.getCurrentUrl(), popup.url);
      });

      it('recovers if an extension URL arrives while the blank page is being selected', async function () {
        const {driver, selected} = setup();
        const initial = driver.onPageChange({appIdKey, pageArray: [parent, {...extension, url: 'about:blank'}]});
        assert.deepEqual(selected, [3]);
        await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
        await initial;
        assert.deepEqual(selected, [3, 1]);
        assert.equal(driver.curContext, '5191.1');
      });

      function startAttachment() {
        const {driver, selected} = setup();
        const events: string[] = [];
        driver.eventEmitter.on(BIDI_EVENT_NAME, ({params}) => events.push(params.name));
        let resolve!: () => void;
        let reject!: (err: Error) => void;
        const flight = new Promise<void>((done, fail) => {
          resolve = done;
          reject = fail;
        });
        let bind!: (valid?: () => boolean) => void;
        driver._remote = {
          isConnected: true,
          selectPage: async (_app: string, id: number, _skip: boolean, fallback: any) => {
            selected.push(id);
            if (id === 3) {
              assert.equal(fallback.pageIdKey, '1');
              bind = (valid = () => true) => fallback.onTargetBound(valid);
              await flight;
            }
          },
        } as any;
        const initial = driver.onPageChange({appIdKey, pageArray: [parent, {...extension, url: 'about:blank'}]});
        const confirm = () => driver.onPageChange({appIdKey, pageArray: [parent, extension]});
        return {driver, initial, confirm, bind, resolve, reject, selected, events};
      }

      for (const urlFirst of [true, false]) {
        it(`returns before attachment finishes without announcing the extension (URL first: ${urlFirst})`, async function () {
          const {driver, initial, confirm, bind, reject, selected, events} = startAttachment();
          if (urlFirst) {
            await confirm();
            assert.deepEqual(selected, [3]);
            bind();
          } else {
            bind();
            assert.deepEqual(selected, [3]);
            await confirm();
          }
          await initial;
          assert.deepEqual(selected, [3, 1]);
          assert.equal(driver.getCurrentUrl(), parent.url);
          assert.deepEqual(events, ['WEBVIEW_5191.1']);
          reject(new Error('late attachment failure'));
          await new Promise<void>((done) => setImmediate(done));
          assert.equal(driver.curContext, '5191.1');
          assert.equal(driver._lastWebviewContext, '5191.1');
          assert.equal(driver.selectingNewPage, false);
          assert.deepEqual(events, ['WEBVIEW_5191.1']);
        });
      }

      it('rechecks the target before replaying a listing and waits when the binding is lost', async function () {
        const {initial, confirm, bind, resolve, selected} = startAttachment();
        let valid = true;
        bind(() => valid);
        const listing = confirm();
        valid = false;
        await listing;
        await new Promise<void>((done) => setImmediate(done));
        assert.deepEqual(selected, [3]);
        resolve();
        await initial;
        assert.deepEqual(selected, [3, 1]);
      });

      it('defers a competing new tab to the existing selection logic', async function () {
        const {driver, initial, bind, resolve, selected} = startAttachment();
        bind();
        await driver.onPageChange({appIdKey, pageArray: [parent, extension, popup]});
        await new Promise<void>((done) => setImmediate(done));
        assert.deepEqual(selected, [3]);
        resolve();
        await initial;
        assert.deepEqual(selected, [3, 2]);
      });

      it('does not return to a closed opener', async function () {
        const {driver, initial, bind, resolve, selected} = startAttachment();
        bind();
        await driver.onPageChange({appIdKey, pageArray: [extension]});
        resolve();
        await initial;
        assert.deepEqual(selected, [3]);
      });

      for (const name of ['NATIVE_APP', 'WEBVIEW_5191.3']) {
        it(`protects explicit ${name} from a stale attachment failure`, async function () {
          const {driver, initial, confirm, bind, reject, selected} = startAttachment();
          await confirm();
          await driver.setContext(name);
          bind();
          reject(new Error('stale selection'));
          await initial;
          assert.equal(driver.curContext, name === 'NATIVE_APP' ? null : '5191.3');
          assert.deepEqual(selected, [3]);
          assert.equal(driver.selectingNewPage, false);
        });
      }

      it('respects explicit re-selection of a blank page even when it becomes an extension', async function () {
        const {driver, selected} = setup();
        await driver.onPageChange({appIdKey, pageArray: [parent, {...extension, url: 'about:blank'}]});
        await driver.setContext('WEBVIEW_5191.3');
        await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
        assert.deepEqual(selected, [3]);
        assert.equal(driver.curContext, '5191.3');
      });

      it('does not override an explicit choice while Safari resolves blank pages', async function () {
        const {driver, selected} = setup();
        const initial = driver.onPageChange(twoBlanks);
        await driver.setContext('WEBVIEW_5191.3');
        await driver.onPageChange({appIdKey, pageArray: [parent, popup, extension]});
        await initial;
        assert.equal(driver.curContext, '5191.3');
        assert.deepEqual(selected, [3]);
      });

      it('cancels pending selection when switching to native', async function () {
        const {driver, selected} = setup();
        const initial = driver.onPageChange(twoBlanks);
        await driver.setContext('NATIVE_APP');
        await initial;
        assert.equal(driver.curContext, null);
        assert.deepEqual(selected, []);
      });

      it('skips a connected extension when the current tab closes', async function () {
        const {driver, selected} = setup();
        driver.opts.safariIgnoreWebHostnames = 'ext.test';
        driver.contexts.push('5191.2', '5191.3');
        driver.curContext = '5191.2';
        await driver.onPageChange({appIdKey, pageArray: [parent, {...extension, isKey: true}]});
        assert.deepEqual(selected, [1]);
      });

      it('falls back to the first ordinary page when no page has a key', async function () {
        const {driver, selected} = setup();
        driver.contexts.push('5191.2', '5191.3');
        driver.curContext = '5191.2';
        await driver.onPageChange({appIdKey, pageArray: [extension, {...parent, isKey: false}]});
        assert.deepEqual(selected, [1]);
      });

      it('does not connect automatically when only an extension remains', async function () {
        const {driver, selected} = setup();
        driver.setCurrentUrl(parent.url);
        await driver.onPageChange({appIdKey, pageArray: [extension]});
        assert.deepEqual(selected, []);
        assert.equal(driver.getCurrentUrl(), null);
      });

      it('preserves automatic selection outside Safari', async function () {
        const {driver, selected} = setup();
        driver.safari = false;
        await driver.onPageChange({appIdKey, pageArray: [parent, extension]});
        assert.deepEqual(selected, [3]);
      });
    });

    const pageChangeNotification = {
      appIdKey: '5191',
      pageArray: [
        {
          id: 1,
          title: 'Appium/welcome',
          url: 'http://127.0.0.1:4443/welcome',
          isKey: true,
        },
        {
          id: 3,
          title: 'Bing!',
          url: 'https://www.bing.com/',
          isKey: false,
        },
        {
          id: 4,
          title: 'Google',
          url: 'https://www.google.com/?client=safari&channel=iphone_bm',
          isKey: true,
        },
        {
          id: 5,
          title: '',
          url: 'about:blank',
          isKey: false,
        },
      ],
    };
    it('should call select page if a new page is introduced and that page is not blacklisted', async function () {
      const driver = new XCUITestDriver({} as any);
      driver.curContext = '5191.5';
      driver.contexts = ['5191.5', '5191.3', '5191.4'];
      let selectPageArgs: (string | number)[] | undefined;
      const remoteMock = {
        isConnected: true,
        selectPage: (...args: any[]) => {
          selectPageArgs = args;
          return {catch: () => {}};
        },
      } as any;
      driver._remote = remoteMock;
      driver.opts.safariIgnoreWebHostnames = 'www.google.com, www.bing.com,yahoo.com, about:blank, ';
      await driver.onPageChange(pageChangeNotification);
      assert.deepStrictEqual(selectPageArgs, ['5191', 1]);
    });
    it('should not call selectPage if a new page is introduced and that page is blacklisted', async function () {
      const driver = new XCUITestDriver({} as any);
      driver.curContext = '5191.1';
      const testContexts = [
        ['5191.1', '5191.3', '5191.4'],
        ['5191.1', '5191.3', '5191.5'],
      ];

      for (const testContext of testContexts) {
        driver.contexts = testContext;
        let selectPageArgs: (string | number)[] | null = null;
        const remoteMock = {
          isConnected: true,
          selectPage: (...args: any[]) => {
            selectPageArgs = args;
            return {catch: () => {}};
          },
        } as any;
        driver._remote = remoteMock;
        driver.opts.safariIgnoreWebHostnames = 'www.google.com, www.bing.com,www.yahoo.com, about:blank, ';
        await driver.onPageChange(pageChangeNotification);
        assert.strictEqual(selectPageArgs, null);
      }
    });
  });
});
