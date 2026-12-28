import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {lstat, readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {it} from 'node:test';
import {promisify} from 'node:util';

import {matchesWdaBundle} from '../../../lib/commands/wda/same-wda-bundle.js';
import {amendCapabilities, GENERIC_CAPS} from '../desired.js';
import {deleteSession, initSession} from '../helpers/session.js';

const {SIMULATOR_UDID: udid, PREBUILT_WDA_PATH: candidate} = process.env;
const runnerId = 'com.facebook.WebDriverAgentRunner.xctrunner';

async function container(type: 'app' | 'data') {
  const result = await promisify(execFile)('xcrun', ['simctl', 'get_app_container', udid!, runnerId, type]);
  return result.stdout.trim();
}

// Diagnostic for this draft: identify installation-time differences on the CI image.
async function compareEntries(left: string, right: string, relative = '', differences: string[] = []) {
  if (differences.length >= 12) {
    return differences;
  }
  const a = path.join(left, relative);
  const b = path.join(right, relative);
  const [x, y] = await Promise.all([lstat(a), lstat(b)]);
  if (x.mode !== y.mode) {
    differences.push(`${relative} mode ${x.mode.toString(8)} to ${y.mode.toString(8)}`);
  }
  if (x.isDirectory() && y.isDirectory()) {
    const [aa, bb] = await Promise.all([readdir(a), readdir(b)]);
    for (const name of new Set([...aa, ...bb])) {
      const item = path.join(relative, name);
      if (!aa.includes(name) || !bb.includes(name)) {
        differences.push(`${item} only in ${aa.includes(name) ? 'source' : 'installed'}`);
      } else {
        await compareEntries(left, right, item, differences);
      }
    }
  } else if (x.isFile() && y.isFile()) {
    const [first, second] = await Promise.all([readFile(a), readFile(b)]);
    if (!first.equals(second)) {
      differences.push(`${relative} content changed`);
    }
  } else {
    differences.push(`${relative} special file`);
  }
  return differences;
}

it('resets WDA session settings across Simulator restarts', {skip: !candidate || !udid}, async (t) => {
  const caps = amendCapabilities(GENERIC_CAPS, {'appium:udid': udid, 'appium:bundleId': 'com.apple.Preferences'});
  let previousApp = '';
  let previousData = '';
  // Warm up, then alternate which arm runs first on the same booted device.
  for (const [index, force] of [true, true, false, false, true, true, false, false, true].entries()) {
    const start = performance.now();
    const client = await initSession(amendCapabilities(caps, {'appium:useNewWDA': force}));
    try {
      const ms = Math.round(performance.now() - start);
      const app = await container('app');
      const data = await container('data');
      const matches = await matchesWdaBundle(candidate!, app);
      const diff = !matches && index === 0 ? await compareEntries(candidate!, app) : [];
      const initial = (await client.getSettings()).disableSpindumps;
      await client.updateSettings({disableSpindumps: true});
      const changed = (await client.getSettings()).disableSpindumps;
      const sameApp = app === previousApp;
      const sameData = data === previousData;
      t.diagnostic(JSON.stringify({index, force, ms, matches, diff, sameApp, sameData, initial, changed}));
      assert.equal(initial, false);
      assert.equal(changed, true);
      previousApp = app;
      previousData = data;
    } finally {
      await deleteSession();
    }
  }
});
