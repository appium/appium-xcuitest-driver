import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {startWdaSession} from '../../lib/commands/wda/startup.js';
import {XCUITestDriver} from '../../lib/driver.js';

describe('process args', function () {
  const BUNDLE_ID = 'com.test.app';
  const driver = new XCUITestDriver({} as any);
  driver.opts.platformVersion = '10.3';
  let mockDriver: sinon.SinonMock;
  const DEFAULT_CAPS = {
    elementResponseFields: undefined,
    disableAutomaticScreenshots: undefined,
    shouldUseCompactResponses: undefined,
    waitForIdleTimeout: undefined,
    shouldWaitForQuiescence: true,
    maxTypingFrequency: 60,
    forceAppLaunch: true,
    forceSimulatorSoftwareKeyboardPresence: true,
    useNativeCachingStrategy: true,
    shouldTerminateApp: true,
    shouldUseSingletonTestManager: true,
    appLaunchStateTimeoutSec: undefined,
    eventloopIdleDelaySec: 0,
  };

  const PROCESS_ARGS_OBJECT = {
    args: ['a', 'b', 'c'],
    env: {a: 'b', c: 'd'},
  };

  const processArgsString = JSON.stringify(PROCESS_ARGS_OBJECT);

  const desired = {
    capabilities: {
      firstMatch: [
        {
          ...DEFAULT_CAPS,
          bundleId: BUNDLE_ID,
          arguments: PROCESS_ARGS_OBJECT.args,
          environment: PROCESS_ARGS_OBJECT.env,
        },
      ],
      alwaysMatch: {},
    },
  };

  beforeEach(function () {
    mockDriver = sinon.mock(driver);
  });

  afterEach(function () {
    mockDriver.verify();
  });

  it('rejects an invalid initial filter before sending the WDA session request', async function () {
    const instance = new XCUITestDriver({} as any);
    instance.initialSettings = Object.freeze({autoAlertIgnorePredicate: 42});
    const proxy = sinon.stub(instance, 'proxyCommand').resolves();
    await assert.rejects(startWdaSession.call(instance, BUNDLE_ID), /autoAlertIgnorePredicate must be a string/);
    sinon.assert.notCalled(proxy);
  });

  for (const action of ['accept', 'dismiss']) {
    it(`sends the initial alert filter in the same WDA request as auto-${action}`, async function () {
      const instance = new XCUITestDriver({} as any);
      const filter = "type == 'XCUIElementTypeSheet'";
      instance.initialSettings = Object.freeze({autoAlertIgnorePredicate: filter, unrelated: true});
      instance.opts.autoAcceptAlerts = action === 'accept';
      instance.opts.autoDismissAlerts = action === 'dismiss';
      const proxy = sinon.stub(instance, 'proxyCommand').resolves();
      await startWdaSession.call(instance, BUNDLE_ID);
      sinon.assert.calledOnceWithExactly(proxy, '/session', 'POST', {
        capabilities: {
          firstMatch: [
            {
              ...DEFAULT_CAPS,
              bundleId: BUNDLE_ID,
              arguments: [],
              environment: {},
              defaultAlertAction: action,
              autoAlertIgnorePredicate: filter,
            },
          ],
          alwaysMatch: {},
        },
      });
    });
  }

  describe('send process args as object', function () {
    it('should send translated POST /session request with valid desired caps to WDA', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/session', 'POST', desired);

      const desiredWithProArgsObject = {
        platformName: 'iOS',
        platformVersion: '10.3',
        deviceName: 'iPhone 6',
        app: 'testapp.app',
        bundleId: BUNDLE_ID,
        processArguments: PROCESS_ARGS_OBJECT,
      };
      driver.validateDesiredCaps(desiredWithProArgsObject);
      await startWdaSession.call(driver, desiredWithProArgsObject.bundleId, desiredWithProArgsObject.processArguments);
    });
  });

  describe('send process args json string', function () {
    it('should send translated POST /session request with valid desired caps to WDA', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/session', 'POST', desired);

      const desiredWithProArgsString = {
        platformName: 'iOS',
        platformVersion: '10.3',
        deviceName: 'iPhone 6',
        app: 'testapp.app',
        bundleId: BUNDLE_ID,
        processArguments: processArgsString,
      };
      driver.validateDesiredCaps(desiredWithProArgsString);
      await startWdaSession.call(driver, desiredWithProArgsString.bundleId, desiredWithProArgsString.processArguments);
    });
  });
});
