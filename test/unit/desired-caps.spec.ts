import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import {errors} from 'appium/driver.js';

import {XCUITestDriver} from '../../lib/driver.js';

describe('desired capabilities', function () {
  let driver: XCUITestDriver;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
  });

  function validate(caps: Record<string, any>): boolean {
    return driver.validateDesiredCaps({platformName: 'iOS', platformVersion: '18.0', ...caps});
  }

  function assertInvalid(caps: Record<string, any>, pattern: RegExp): void {
    assert.throws(
      () => validate(caps),
      (err: Error) => {
        assert.ok(err instanceof errors.SessionNotCreatedError, `${err.name} is not SessionNotCreatedError`);
        assert.match(err.message, pattern);
        return true;
      },
    );
  }

  describe('otherApps', function () {
    for (const otherApps of ['', '/a.app', '["/a.app", "/b.app"]', ['/a.app', '/b.app'], [], null]) {
      it(`accepts ${JSON.stringify(otherApps)}`, function () {
        assert.ok(validate({otherApps}));
      });
    }

    it('rejects invalid otherApps before creating a session', async function () {
      await assert.rejects(
        driver.createSession({
          alwaysMatch: {
            platformName: 'iOS',
            'appium:automationName': 'XCUITest',
            'appium:otherApps': ['/a.app', 1],
          },
          firstMatch: [{}],
        }),
        (err: Error) => err instanceof errors.InvalidArgumentError && err.message.includes('otherApps'),
      );
      assert.equal(driver.sessionId, null);
    });

    for (const otherApps of [false, 0, {}, ' [invalid', ['/a.app', 1], [null], '["/a.app", 1]']) {
      it(`rejects ${JSON.stringify(otherApps)}`, function () {
        assert.throws(
          () => validate({otherApps}),
          (err: Error) => err instanceof errors.InvalidArgumentError && err.message.includes('otherApps'),
        );
      });
    }
  });

  describe('constraints', function () {
    it('accepts only booleans for useNativePointerTypes', function () {
      assert.ok(validate({useNativePointerTypes: true}));
      assert.ok(validate({useNativePointerTypes: false}));
      assertInvalid({useNativePointerTypes: 'mouse'}, /useNativePointerTypes/);
    });

    for (const platformName of ['iOS', 'ios', 'tvOS', 'TVOS', 'watchOS', 'watchos']) {
      it(`should accept the supported platformName ${platformName}`, function () {
        assert.strictEqual(validate({platformName}), true);
      });
    }

    for (const platformName of ['Android', 'macOS', 'visionOS']) {
      it(`should reject the platformName ${platformName}`, function () {
        assertInvalid({platformName}, /platformName/);
      });
    }

    it('should require platformName', function () {
      assertInvalid({platformName: undefined}, /platformName/);
    });

    it('should only accept the upper-case orientations', function () {
      assert.strictEqual(validate({orientation: 'LANDSCAPE'}), true);
      assert.strictEqual(validate({orientation: 'PORTRAIT'}), true);
      assertInvalid({orientation: 'UPSIDE_DOWN'}, /orientation/);
    });

    for (const pageLoadStrategy of ['none', 'EAGER', 'Normal']) {
      it(`should accept the page load strategy ${pageLoadStrategy}`, function () {
        assert.strictEqual(validate({pageLoadStrategy}), true);
      });
    }

    it('should reject an unknown page load strategy', function () {
      assertInvalid({pageLoadStrategy: 'fast'}, /pageLoadStrategy/);
    });
  });

  describe('driver-level validation', function () {
    it('should require keychainPath and keychainPassword together', function () {
      assert.strictEqual(validate({keychainPath: '/tmp/a.keychain', keychainPassword: 'pass'}), true);
      assert.throws(() => validate({keychainPath: '/tmp/a.keychain'}), /keychainPassword/);
      assert.throws(() => validate({keychainPassword: 'pass'}), /keychainPassword/);
    });

    it('should reject a webDriverAgentUrl that is not a URL', function () {
      assert.strictEqual(validate({webDriverAgentUrl: 'http://127.0.0.1:8100'}), true);
      assert.throws(() => validate({webDriverAgentUrl: 'localhost 8100'}), /webDriverAgentUrl/);
    });

    it('should not allow browserName together with bundleId', function () {
      assert.strictEqual(validate({browserName: 'Safari'}), true);
      assert.strictEqual(validate({browserName: 'Safari', app: '/tmp/My.app'}), true);
      assert.throws(() => validate({browserName: 'Safari', bundleId: 'com.example.App'}), /bundleId/);
    });

    it('should accept permissions as a JSON map of bundle ids to service maps', function () {
      const permissions = JSON.stringify({'com.example.App': {calendar: 'YES'}, 'com.example.Other': {}});
      assert.strictEqual(validate({permissions}), true);
    });

    it('should reject permissions that are not a JSON map of service maps', function () {
      for (const permissions of ['{bad json', '{"com.example.App": "YES"}', '{"com.example.App": ["calendar"]}']) {
        assert.throws(() => validate({permissions}), /expected to be a valid object/, permissions);
      }
    });

    it('should normalize commandTimeouts given as a single number', function () {
      const caps: Record<string, any> = {platformName: 'iOS', commandTimeouts: '120000'};
      assert.strictEqual(driver.validateDesiredCaps(caps), true);
      assert.deepStrictEqual(caps.commandTimeouts, {default: 120000});
    });

    it('should normalize commandTimeouts given as a JSON number', function () {
      // python-client sends an int as is, e.g. `options.command_timeouts = 120000`
      const caps: Record<string, any> = {platformName: 'iOS', commandTimeouts: 120000};
      assert.strictEqual(driver.validateDesiredCaps(caps), true);
      assert.deepStrictEqual(caps.commandTimeouts, {default: 120000});
    });

    it('should normalize commandTimeouts given as a JSON map', function () {
      const caps: Record<string, any> = {platformName: 'iOS', commandTimeouts: '{"findElement": 5000}'};
      assert.strictEqual(driver.validateDesiredCaps(caps), true);
      assert.deepStrictEqual(caps.commandTimeouts, {findElement: 5000});
    });

    it('should reject invalid commandTimeouts', function () {
      for (const commandTimeouts of ['{bad json', '[1000]']) {
        assert.throws(() => validate({commandTimeouts}), /valid JSON object/, commandTimeouts);
      }
      for (const commandTimeouts of ['{"findElement": 0}', '{"findElement": 1.5}']) {
        assert.throws(() => validate({commandTimeouts}), /natural number/, commandTimeouts);
      }
    });

    it('should reject a platformVersion that is not a version', function () {
      assert.throws(() => validate({platformVersion: 'latest'}), /platformVersion/);
    });
  });
});
