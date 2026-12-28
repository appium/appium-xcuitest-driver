import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {it} from 'node:test';
import {promisify} from 'node:util';

import {amendCapabilities, GENERIC_CAPS} from '../desired.js';
import {deleteSession, initSession} from '../helpers/session.js';

const {SIMULATOR_UDID: udid, PREBUILT_WDA_PATH: candidate} = process.env;

it('reuses the Simulator WDA bundle and resets settings between sessions', {skip: !candidate || !udid}, async () => {
  const caps = amendCapabilities(GENERIC_CAPS, {'appium:udid': udid, 'appium:bundleId': 'com.apple.Preferences'});
  let previousApp = '';
  for (const force of [true, false]) {
    const client = await initSession(amendCapabilities(caps, {'appium:useNewWDA': force}));
    try {
      const result = await promisify(execFile)('xcrun', [
        'simctl',
        'get_app_container',
        udid!,
        'com.facebook.WebDriverAgentRunner.xctrunner',
        'app',
      ]);
      const app = result.stdout.trim();
      assert.ok(app);
      assert.equal((await client.getSettings()).disableSpindumps, false);
      if (force) {
        previousApp = app;
        await client.updateSettings({disableSpindumps: true});
        assert.equal((await client.getSettings()).disableSpindumps, true);
      } else {
        assert.equal(app, previousApp);
      }
    } finally {
      await deleteSession();
    }
  }
});
