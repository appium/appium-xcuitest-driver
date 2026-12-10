import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('app management commands', function () {
  const driver = new XCUITestDriver({} as any);
  let mockDriver: sinon.SinonMock;

  beforeEach(function () {
    mockDriver = sinon.mock(driver);
  });

  afterEach(function () {
    mockDriver.verify();
  });

  describe('mobile: launchApp', function () {
    it('should not make the app the application under test by default', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/wda/apps/launch', 'POST', {bundleId: 'com.test.app'});
      await driver.execute('mobile: launchApp', {bundleId: 'com.test.app'});
    });

    it('should make the app the application under test if asAppUnderTest is enabled', async function () {
      mockDriver
        .expects('proxyCommand')
        .once()
        .withExactArgs('/wda/apps/launch', 'POST', {
          bundleId: 'com.test.app',
          arguments: ['-AppleLanguages', '(ja)'],
          environment: {a: 'b'},
          asAppUnderTest: true,
        });
      await driver.execute('mobile: launchApp', {
        bundleId: 'com.test.app',
        arguments: ['-AppleLanguages', '(ja)'],
        environment: {a: 'b'},
        asAppUnderTest: true,
      });
    });

    it('should not pass asAppUnderTest to WDA if it is disabled', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/wda/apps/launch', 'POST', {bundleId: 'com.test.app'});
      await driver.execute('mobile: launchApp', {bundleId: 'com.test.app', asAppUnderTest: false});
    });
  });
  describe('background', function () {
    let proxy: sinon.SinonStub;

    beforeEach(function () {
      proxy = sinon.stub(driver, 'proxyCommand').resolves();
    });

    afterEach(function () {
      proxy.restore();
    });

    const restoredAfter = (duration: number) => [['/wda/deactivateApp', 'POST', {duration}, true]];
    const keptInBackground = [['/wda/homescreen', 'POST', {}, false]];

    for (const [title, seconds, expected] of [
      ['a number of seconds', 5, restoredAfter(5)],
      ['zero seconds', 0, restoredAfter(0)],
      ['a string with a number of seconds', '5', restoredAfter(5)],
      ['a string with a fraction of seconds', '0.5', restoredAfter(0.5)],
      ['a negative number', -1, keptInBackground],
      ['a string with a negative number', '-1', keptInBackground],
      ['no value', undefined, keptInBackground],
      ['null', null, keptInBackground],
      ['a timeout in milliseconds', {timeout: 5000}, restoredAfter(5)],
      ['a timeout string in milliseconds', {timeout: '5000'}, restoredAfter(5)],
      ['a null timeout', {timeout: null}, keptInBackground],
      ['a negative timeout', {timeout: -2}, keptInBackground],
    ] as const) {
      it(`should accept ${title}`, async function () {
        await driver.background(seconds as any);

        assert.deepStrictEqual(proxy.args, expected);
      });
    }

    for (const seconds of ['five', {timeout: 'five'}]) {
      it(`should reject ${JSON.stringify(seconds)}`, async function () {
        await assert.rejects(driver.background(seconds as any), errors.InvalidArgumentError);

        assert.strictEqual(proxy.notCalled, true);
      });
    }

    it('should restore the app after the given seconds of mobile: backgroundApp', async function () {
      await driver.execute('mobile: backgroundApp', {seconds: '2'});

      assert.deepStrictEqual(proxy.args, restoredAfter(2));
    });
  });
});
