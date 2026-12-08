import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, before, after, beforeEach} from 'node:test';

import {fs, plist, tempDir, zip} from 'appium/support.js';

import {AppInfosCache} from '../../lib/app-infos-cache.js';
import {log} from '../../lib/logger.js';
import {FIXTURE_APP_BUNDLE_ID, FIXTURE_APP_PATH} from '../setup.js';

describe('AppInfosCache', function () {
  // Real .app and .ipa bundles usually ship a binary Info.plist, so run the same checks on a binary
  // copy of the XML fixture generated at test time
  for (const binary of [false, true]) {
    describe(`retrieves info from different types of apps (${binary ? 'binary' : 'XML'} Info.plist)`, function () {
      let tmpRoot: string;
      let appPath: string;
      let ipaPath: string;
      let cache: AppInfosCache;

      before(async function () {
        tmpRoot = await tempDir.openDir();
        appPath = FIXTURE_APP_PATH;
        if (binary) {
          appPath = path.join(tmpRoot, 'FixtureApp.app');
          await fs.mkdirp(appPath);
          const info = await plist.parsePlistFile(path.join(FIXTURE_APP_PATH, 'Info.plist'));
          const infoPlistPath = path.join(appPath, 'Info.plist');
          await fs.writeFile(infoPlistPath, plist.createBinaryPlist(info));
          assert.strictEqual((await fs.readFile(infoPlistPath)).subarray(0, 8).toString(), 'bplist00');
        }
        const destDir = path.join(tmpRoot, 'ipa', 'Payload', 'FixtureApp.app');
        await fs.mkdirp(destDir);
        await fs.copyFile(appPath, destDir);
        ipaPath = path.join(tmpRoot, 'FixtureApp.ipa');
        await zip.toArchive(ipaPath, {
          cwd: path.join(tmpRoot, 'ipa'),
        });
      });

      after(async function () {
        if (tmpRoot) {
          await fs.rimraf(tmpRoot);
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
        const info = await cache.put(appPath);
        assert.strictEqual(info.CFBundleIdentifier, FIXTURE_APP_BUNDLE_ID);
        const info2 = await cache.put(appPath);
        assert.strictEqual(info, info2);
      });

      it('should extract cached info', async function () {
        assert.deepStrictEqual(await cache.extractAppPlatforms(appPath), ['iPhoneSimulator']);
        assert.strictEqual(await cache.extractBundleId(ipaPath), FIXTURE_APP_BUNDLE_ID);
        assert.strictEqual(await cache.extractExecutableName(ipaPath), 'FixtureApp');
      });
    });
  }
});
