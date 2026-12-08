import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
  isTvOs,
  isWatchOs,
  normalizePlatformName,
  normalizePlatformVersion,
  supportsApiLevel17,
  supportsApiLevel18,
  supportsApiLevel27,
  toApiLevelRequirementText,
} from '../../lib/utils/index.js';

describe('utils/platform', function () {
  describe('isTvOs / isWatchOs', function () {
    it('should match platform names case-insensitively', function () {
      for (const name of ['tvOS', 'tvos', 'TVOS']) {
        assert.strictEqual(isTvOs(name), true);
        assert.strictEqual(isWatchOs(name), false);
      }
      for (const name of ['watchOS', 'watchos', 'WATCHOS']) {
        assert.strictEqual(isWatchOs(name), true);
        assert.strictEqual(isTvOs(name), false);
      }
    });

    it('should not match other or missing platform names', function () {
      for (const name of ['iOS', 'tv', 'appletvos', 'watch', '', null, undefined]) {
        assert.strictEqual(isTvOs(name), false);
        assert.strictEqual(isWatchOs(name), false);
      }
    });
  });

  describe('normalizePlatformName', function () {
    it('should return the canonical spelling', function () {
      assert.strictEqual(normalizePlatformName('TVOS'), 'tvOS');
      assert.strictEqual(normalizePlatformName('WatchOS'), 'watchOS');
      assert.strictEqual(normalizePlatformName('ios'), 'iOS');
    });

    it('should fall back to iOS', function () {
      for (const name of ['Android', '', null, undefined]) {
        assert.strictEqual(normalizePlatformName(name), 'iOS');
      }
    });
  });

  describe('normalizePlatformVersion', function () {
    it('should keep only the major and minor parts', function () {
      assert.strictEqual(normalizePlatformVersion('17.4.1'), '17.4');
      assert.strictEqual(normalizePlatformVersion('18'), '18.0');
    });

    it('should reject values without a version number', function () {
      assert.throws(() => normalizePlatformVersion('latest'), /valid version number/);
    });
  });

  describe('supportsApiLevel', function () {
    it('should compare iOS and tvOS versions against the API level', function () {
      for (const platformName of ['iOS', 'tvOS', undefined]) {
        assert.strictEqual(supportsApiLevel17('16.4', platformName), false);
        assert.strictEqual(supportsApiLevel17('17.0', platformName), true);
        assert.strictEqual(supportsApiLevel18('17.5', platformName), false);
        assert.strictEqual(supportsApiLevel18('18.1', platformName), true);
      }
    });

    it('should use the watchOS equivalent versions below 26', function () {
      assert.strictEqual(supportsApiLevel17('9.6', 'watchOS'), false);
      assert.strictEqual(supportsApiLevel17('10.0', 'watchOS'), true);
      assert.strictEqual(supportsApiLevel18('10.5', 'watchOS'), false);
      assert.strictEqual(supportsApiLevel18('11.0', 'watchOS'), true);
      assert.strictEqual(supportsApiLevel18('26.0', 'watchOS'), true);
    });

    it('should not apply the watchOS offset to other platforms', function () {
      assert.strictEqual(supportsApiLevel17('10.0', 'iOS'), false);
      assert.strictEqual(supportsApiLevel18('11.0', 'tvOS'), false);
    });

    it('should gate API level 27 on the raw version', function () {
      assert.strictEqual(supportsApiLevel27('26.4'), false);
      assert.strictEqual(supportsApiLevel27('27.0'), true);
    });

    it('should report no support without a platform version', function () {
      for (const version of [undefined, null, '']) {
        assert.strictEqual(supportsApiLevel17(version, 'iOS'), false);
        assert.strictEqual(supportsApiLevel18(version, 'watchOS'), false);
        assert.strictEqual(supportsApiLevel27(version), false);
      }
    });
  });

  describe('toApiLevelRequirementText', function () {
    it('should name the platform and its own version', function () {
      assert.strictEqual(toApiLevelRequirementText(17, 'tvOS'), 'tvOS 17.0');
      assert.strictEqual(toApiLevelRequirementText(18, 'iOS'), 'iOS 18.0');
      assert.strictEqual(toApiLevelRequirementText(17, 'watchOS'), 'watchOS 10.0');
      assert.strictEqual(toApiLevelRequirementText(18, 'watchOS'), 'watchOS 11.0');
      assert.strictEqual(toApiLevelRequirementText(26, 'watchOS'), 'watchOS 26.0');
      assert.strictEqual(toApiLevelRequirementText(27, 'watchOS'), 'watchOS 27.0');
    });

    it('should be platform-agnostic without a platform name', function () {
      assert.strictEqual(toApiLevelRequirementText(18), 'API level 18');
      assert.strictEqual(toApiLevelRequirementText(17, null), 'API level 17');
    });
  });
});
