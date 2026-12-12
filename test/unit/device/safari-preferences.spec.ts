import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {buildSafariPreferences} from '../../../lib/device/safari-preferences.js';

// the capability type requires safariGlobalPreferences, but it is optional at runtime
const build = (opts: Record<string, unknown>) =>
  buildSafariPreferences(opts as Parameters<typeof buildSafariPreferences>[0]);

describe('buildSafariPreferences', function () {
  it('returns no preferences when no Safari option is given', function () {
    assert.deepStrictEqual(build({}), {});
  });

  for (const [allowPopups, expected] of [
    [true, 1],
    [false, 0],
  ] as const) {
    it(`maps safariAllowPopups=${allowPopups} to both popup preference aliases as ${expected}`, function () {
      assert.deepStrictEqual(build({safariAllowPopups: allowPopups}), {
        WebKitJavaScriptCanOpenWindowsAutomatically: expected,
        JavaScriptCanOpenWindowsAutomatically: expected,
      });
    });
  }

  for (const [ignoreFraudWarning, expected] of [
    [true, 0],
    [false, 1],
  ] as const) {
    it(`maps safariIgnoreFraudWarning=${ignoreFraudWarning} to WarnAboutFraudulentWebsites=${expected}`, function () {
      assert.deepStrictEqual(build({safariIgnoreFraudWarning: ignoreFraudWarning}), {
        WarnAboutFraudulentWebsites: expected,
      });
    });
  }

  it('maps safariOpenLinksInBackground to OpenLinksInBackground', function () {
    assert.deepStrictEqual(build({safariOpenLinksInBackground: true}), {OpenLinksInBackground: 1});
  });

  it('lets the capability-derived values override safariGlobalPreferences without mutating them', function () {
    const safariGlobalPreferences = {
      WarnAboutFraudulentWebsites: 1,
      WebKitJavaScriptCanOpenWindowsAutomatically: 1,
      Custom: 'x',
    };

    const prefs = build({
      safariGlobalPreferences,
      safariAllowPopups: false,
      safariIgnoreFraudWarning: true,
    });

    assert.deepStrictEqual(prefs, {
      WarnAboutFraudulentWebsites: 0,
      WebKitJavaScriptCanOpenWindowsAutomatically: 0,
      JavaScriptCanOpenWindowsAutomatically: 0,
      Custom: 'x',
    });
    assert.strictEqual(safariGlobalPreferences.WarnAboutFraudulentWebsites, 1);
  });
});
