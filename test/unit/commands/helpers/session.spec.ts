import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import {DEFAULT_WS_PATHNAME_PREFIX} from 'appium/driver.js';
import sinon from 'sinon';

import {
  removeAllSessionWebSocketHandlers,
  shouldSetInitialSafariUrl,
  type SafariUrlSessionOpts,
} from '../../../../lib/commands/helpers/session.js';

describe('session helpers', function () {
  describe('removeAllSessionWebSocketHandlers', function () {
    const sessionId = 'c5d7a0b2-3f41-4e6a-9b8c-1d2e3f405162';
    const otherSessionId = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    const syslogPathname = (id: string) => `${DEFAULT_WS_PATHNAME_PREFIX}/session/${id}/appium/device/syslog`;
    let handlers: Record<string, unknown>;
    let server: {
      getWebSocketHandlers: sinon.SinonStub;
      removeWebSocketHandler: sinon.SinonStub;
    };

    beforeEach(function () {
      handlers = {[syslogPathname(sessionId)]: {}, [syslogPathname(otherSessionId)]: {}};
      // Same filtering as the Appium server: only pathnames containing the given value
      server = {
        getWebSocketHandlers: sinon
          .stub()
          .callsFake(async (keysFilter?: string | null) =>
            Object.fromEntries(
              Object.entries(handlers).filter(
                ([pathname]) => typeof keysFilter !== 'string' || pathname.includes(keysFilter),
              ),
            ),
          ),
        removeWebSocketHandler: sinon.stub().resolves(true),
      };
    });

    it('should remove the handlers of the current session only', async function () {
      await removeAllSessionWebSocketHandlers.call({sessionId, server});
      assert.deepStrictEqual(server.removeWebSocketHandler.args, [[syslogPathname(sessionId)]]);
    });

    it('should not query the server without a session id', async function () {
      await removeAllSessionWebSocketHandlers.call({sessionId: null, server});
      assert.strictEqual(server.getWebSocketHandlers.called, false);
      assert.strictEqual(server.removeWebSocketHandler.called, false);
    });

    it('should not remove anything if the server cannot list web socket handlers', async function () {
      const {removeWebSocketHandler} = server;
      await removeAllSessionWebSocketHandlers.call({sessionId, server: {removeWebSocketHandler}});
      assert.strictEqual(removeWebSocketHandler.called, false);
    });

    it('should resolve without a server', async function () {
      await assert.doesNotReject(removeAllSessionWebSocketHandlers.call({sessionId, server: null}));
    });
  });

  describe('shouldSetInitialSafariUrl', function () {
    const cases: [string, SafariUrlSessionOpts, boolean][] = [
      ['set the initial URL if no URL capability is given', {}, true],
      ['set the initial URL if safariInitialUrl is given', {safariInitialUrl: 'https://appium.io'}, true],
      ['not set the initial URL if safariInitialUrl is an empty string', {safariInitialUrl: ''}, false],
      ['not set the initial URL with noReset and no safariInitialUrl', {noReset: true}, false],
      [
        'not set the initial URL with noReset and a null safariInitialUrl',
        {noReset: true, safariInitialUrl: null},
        false,
      ],
      [
        'not set the initial URL if safariInitialUrl is an empty string, even with noReset',
        {noReset: true, safariInitialUrl: ''},
        false,
      ],
      [
        'set the initial URL if safariInitialUrl is given, even with noReset',
        {noReset: true, safariInitialUrl: 'https://appium.io'},
        true,
      ],
      [
        'not set the initial URL if initialDeeplinkUrl is given, even with safariInitialUrl',
        {initialDeeplinkUrl: 'https://appium.io', safariInitialUrl: 'https://github.com'},
        false,
      ],
      ['set the initial URL if initialDeeplinkUrl is an empty string', {initialDeeplinkUrl: ''}, true],
    ];
    for (const [title, opts, expected] of cases) {
      it(`should ${title}`, function () {
        assert.strictEqual(shouldSetInitialSafariUrl(opts), expected);
      });
    }
  });
});
