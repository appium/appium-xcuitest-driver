import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';

import * as xcode from 'appium-xcode';

import {getAndCheckIosSdkVersion} from '../../lib/utils/xcode.js';

describe('getAndCheckIosSdkVersion', function () {
  afterEach(function () {
    xcode.getMaxIOSSDK.cache.clear();
  });

  it('does not keep the failure cached for later calls', async function () {
    const failed = Promise.reject(new Error('xcrun timed out'));
    failed.catch(() => {});
    // the memoization key is the first argument, which is undefined for a no-arg call
    xcode.getMaxIOSSDK.cache.set(undefined, failed);

    await assert.rejects(getAndCheckIosSdkVersion(), /Could not determine iOS SDK version: xcrun timed out/);
    assert.equal(xcode.getMaxIOSSDK.cache.size, 0);
  });

  it('returns the cached SDK version', async function () {
    xcode.getMaxIOSSDK.cache.set(undefined, Promise.resolve('18.5'));
    assert.equal(await getAndCheckIosSdkVersion(), '18.5');
  });
});
