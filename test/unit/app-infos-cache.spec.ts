import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, before, after, beforeEach} from 'node:test';

import {fs, tempDir, zip} from 'appium/support.js';

import {AppInfosCache} from '../../lib/app-infos-cache.js';
import {log} from '../../lib/logger.js';
import {FIXTURE_APP_BUNDLE_ID, FIXTURE_APP_PATH} from '../setup.js';

describe('AppInfosCache', function () {
  describe('retrives info from different types of apps', function () {
    let ipaPath: string;
    let cache: AppInfosCache;

    before(async function () {
      const tmpDir = await tempDir.openDir();
      try {
        const destDir = path.join(tmpDir, 'Payload', 'FixtureApp.app');
        await fs.mkdirp(destDir);
        await fs.copyFile(FIXTURE_APP_PATH, destDir);
        ipaPath = await tempDir.path({
          prefix: 'foo',
          suffix: '.ipa',
        });
        await zip.toArchive(ipaPath, {
          cwd: tmpDir,
        });
      } finally {
        await fs.rimraf(tmpDir);
      }
    });

    after(async function () {
      if (ipaPath && (await fs.exists(ipaPath))) {
        await fs.rimraf(ipaPath);
        ipaPath = '';
      }
    });

    beforeEach(function () {
      cache = new AppInfosCache(log);
    });

    it('should cache ipa', async function () {
      const info = await cache.put(ipaPath);
      assert.strictEqual(info.CFBundleIdentifier, FIXTURE_APP_BUNDLE_ID);
      const info2 = await cache.put(ipaPath);
      assert.strictEqual(info, info2);
    });

    it('should cache app', async function () {
      const info = await cache.put(FIXTURE_APP_PATH);
      assert.strictEqual(info.CFBundleIdentifier, FIXTURE_APP_BUNDLE_ID);
      const info2 = await cache.put(FIXTURE_APP_PATH);
      assert.strictEqual(info, info2);
    });

    it('should extract cached info', async function () {
      assert.deepStrictEqual(await cache.extractAppPlatforms(FIXTURE_APP_PATH), ['iPhoneSimulator']);
      assert.strictEqual(await cache.extractBundleId(ipaPath), FIXTURE_APP_BUNDLE_ID);
      assert.strictEqual(await cache.extractExecutableName(ipaPath), 'FixtureApp');
    });
  });
});
