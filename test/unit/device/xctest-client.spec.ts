import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {describe, it, beforeEach, afterEach} from 'node:test';

import type {XCTestRunResult, XCTestRunStage, XCTestSummary} from 'appium-ios-remotexpc';
import {errors} from 'appium/driver.js';
import {logger} from 'appium/support.js';
import sinon from 'sinon';

import {InstallationProxyClient} from '../../../lib/device/installation-proxy-client.js';
import {TunnelRequiredError} from '../../../lib/device/remote-xpc/utils.js';
import {XCUITestDriver} from '../../../lib/driver.js';

type RunnerEvent = ['xctest', Record<string, any>] | ['step', XCTestRunStage];

class FakeRunner extends EventEmitter {
  static instances: FakeRunner[] = [];
  static events: RunnerEvent[] = [];
  static result: XCTestRunResult = runResult('passed');

  constructor(readonly options: Record<string, any>) {
    super();
    FakeRunner.instances.push(this);
  }

  async run(): Promise<XCTestRunResult> {
    for (const [name, payload] of FakeRunner.events) {
      this.emit(name, payload);
    }
    return FakeRunner.result;
  }
}

function summary(overrides: Partial<XCTestSummary> = {}): XCTestSummary {
  return {
    runCount: 2,
    skipCount: 0,
    failureCount: 0,
    expectedFailureCount: 0,
    uncaughtExceptionCount: 0,
    testDuration: 1.5,
    totalDuration: 2.5,
    ...overrides,
  };
}

function runResult(
  status: XCTestRunResult['status'],
  extra: Partial<Omit<XCTestRunResult, 'status'>> = {testSummary: summary()},
): XCTestRunResult {
  return {status, sessionIdentifier: 'session-id', testRunnerPid: 4321, durationMs: 2500, ...extra};
}

function finished(identifier: string, status: string, duration = 1.5): RunnerEvent {
  return ['xctest', {type: 'testCaseFinished', identifier, status, duration}];
}

describe('XCTestClient', function () {
  let driver: XCUITestDriver;
  let facade: {getXCTestRunner: sinon.SinonStub; assertTunnelTier: sinon.SinonStub};
  let installProxy: {listApplications: sinon.SinonStub; installApplication: sinon.SinonStub; close: sinon.SinonStub};
  let createInstallProxy: sinon.SinonStub;
  let mobileInstallApp: sinon.SinonStub;

  beforeEach(function () {
    FakeRunner.instances = [];
    FakeRunner.events = [];
    FakeRunner.result = runResult('passed');
    driver = new XCUITestDriver({} as any);
    driver.opts.platformVersion = '18.2';
    sinon.stub(driver, 'isRealDevice').returns(true);
    sinon.stub(driver, 'device').get(() => ({udid: 'device-udid'}));
    facade = {
      getXCTestRunner: sinon.stub().resolves(FakeRunner),
      assertTunnelTier: sinon.stub().resolves(),
    };
    sinon.stub(driver, 'remoteXPCFacade').get(() => facade);
    installProxy = {
      listApplications: sinon.stub().resolves({}),
      installApplication: sinon.stub().resolves(),
      close: sinon.stub().resolves(),
    };
    createInstallProxy = sinon.stub(InstallationProxyClient, 'create').resolves(installProxy as any);
    mobileInstallApp = sinon.stub(driver, 'mobileInstallApp').resolves();
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('device gating', function () {
    for (const [title, isRealDevice, platformVersion] of [
      ['a simulator', false, '18.2'],
      ['a real device below iOS 18', true, '17.5'],
      ['a real device without a platform version', true, undefined],
    ] as const) {
      it(`should reject ${title} without contacting RemoteXPC`, async function () {
        (driver.isRealDevice as sinon.SinonStub).returns(isRealDevice);
        driver.opts.platformVersion = platformVersion;
        await assert.rejects(driver.mobileListXCTestBundles(), /only supported on real devices/);
        await assert.rejects(driver.mobileRunXCTest('runner', 'aut', 'tests'), /only supported on real devices/);
        await assert.rejects(driver.mobileInstallXCTestBundle('/tmp/Runner.ipa'), /only supported on real devices/);
        assert.strictEqual(mobileInstallApp.notCalled, true);
        assert.strictEqual(facade.getXCTestRunner.notCalled, true);
        assert.strictEqual(facade.assertTunnelTier.notCalled, true);
        assert.strictEqual(createInstallProxy.notCalled, true);
      });
    }
  });

  describe('run', function () {
    it('should pass every option to the XCTest runner', async function () {
      await driver.execute('mobile: runXCTest', [
        {
          testRunnerBundleId: 'com.example.Runner.xctrunner',
          appUnderTestBundleId: 'com.example.App',
          xctestBundleId: 'com.example.RunnerTests',
          args: ['-flag'],
          testType: 'app',
          env: {MODE: 'ci'},
          timeout: 1234,
        },
      ]);
      assert.strictEqual(FakeRunner.instances.length, 1);
      assert.deepStrictEqual(FakeRunner.instances[0].options, {
        udid: 'device-udid',
        testRunnerBundleId: 'com.example.Runner.xctrunner',
        appUnderTestBundleId: 'com.example.App',
        xctestBundleId: 'com.example.RunnerTests',
        timeoutMs: 1234,
        launchEnvironment: {MODE: 'ci'},
        launchArguments: ['-flag'],
        killExisting: true,
        testType: 'app',
      });
    });

    it('should default to a UI test with no arguments and a six minute timeout', async function () {
      await driver.mobileRunXCTest('runner', 'aut', 'tests');
      const {options} = FakeRunner.instances[0];
      assert.strictEqual(options.testType, 'ui');
      assert.deepStrictEqual(options.launchArguments, []);
      assert.strictEqual(options.timeoutMs, 360000);
    });

    it('should reject logic tests before loading the runner', async function () {
      // The exact message tells the client's guard apart from the one in runXCTestViaRemoteXPC
      await assert.rejects(driver.mobileRunXCTest('runner', 'aut', 'tests', [], 'logic'), {
        message: 'Logic XCTests on real devices are not supported.',
      });
      assert.strictEqual(facade.getXCTestRunner.notCalled, true);
    });

    it('should collect per-test results and attach failure details', async function () {
      FakeRunner.events = [
        ['step', 'launch_runner'],
        [
          'xctest',
          {type: 'testCaseFailed', testClass: 'SuiteTests', method: 'testB', message: 'boom', file: 'B.swift', line: 7},
        ],
        finished('SuiteTests/testA', 'passed', 0.5),
        finished('SuiteTests/testB', 'failed', 2),
        finished('SuiteTests/testC', 'crashed', 3),
      ];
      FakeRunner.result = runResult('failed', {testSummary: summary({runCount: 3, failureCount: 2})});
      const result = await driver.mobileRunXCTest('runner', 'aut', 'tests');
      assert.deepStrictEqual(result, {
        results: [
          {testName: 'SuiteTests/testA', passed: true, crashed: false, status: 'passed', duration: 0.5},
          {
            testName: 'SuiteTests/testB',
            passed: false,
            crashed: false,
            status: 'failed',
            duration: 2,
            failureMessage: 'boom',
            location: 'B.swift:7',
          },
          {testName: 'SuiteTests/testC', passed: false, crashed: true, status: 'crashed', duration: 3},
        ],
        code: 1,
        signal: null,
        passed: false,
      });
    });

    it('should record a test that finished without a status as failed', async function () {
      FakeRunner.events = [finished('SuiteTests/testA', '')];
      FakeRunner.result = runResult('failed', {testSummary: summary({runCount: 1, failureCount: 1})});
      const result = await driver.mobileRunXCTest('runner', 'aut', 'tests');
      assert.deepStrictEqual(result.results, [
        {testName: 'SuiteTests/testA', passed: false, crashed: false, status: 'failed', duration: 1.5},
      ]);
      assert.deepStrictEqual([result.passed, result.code], [false, 1]);
    });

    it('should report success when every test passed', async function () {
      FakeRunner.events = [finished('SuiteTests/testA', 'passed'), finished('SuiteTests/testB', 'passed')];
      const result = await driver.mobileRunXCTest('runner', 'aut', 'tests');
      assert.strictEqual(result.passed, true);
      assert.strictEqual(result.code, 0);
    });

    it('should fall back to the run summary when no per-test events arrive', async function () {
      FakeRunner.result = runResult('failed', {testSummary: summary({failureCount: 2})});
      const failed = await driver.mobileRunXCTest('runner', 'aut', 'tests');
      assert.deepStrictEqual([failed.passed, failed.code, failed.results], [false, 1, []]);

      FakeRunner.result = runResult('passed');
      const passed = await driver.mobileRunXCTest('runner', 'aut', 'tests');
      assert.deepStrictEqual([passed.passed, passed.code], [true, 0]);
    });

    it('should report a failed run without a summary or per-test events as failed', async function () {
      // the driver's XCTest logger is module-private; spy on the shared logger it delegates to
      const warn = sinon.spy(logger.getLogger().unwrap(), 'warn');
      FakeRunner.result = runResult('failed', {error: 'Exec callback listener failed: socket closed'});
      const result = await driver.mobileRunXCTest('runner', 'aut', 'tests');
      assert.deepStrictEqual(result, {results: [], code: 1, signal: null, passed: false});
      assert.strictEqual(
        warn.calledWithMatch(
          sinon.match.string,
          'XCTest run completed with error: Exec callback listener failed: socket closed',
        ),
        true,
      );
    });

    it('should report a failed run as failed when a failing test never finished', async function () {
      FakeRunner.events = [
        [
          'xctest',
          {type: 'testCaseFailed', testClass: 'SuiteTests', method: 'testB', message: 'boom', file: 'B.swift', line: 7},
        ],
        finished('SuiteTests/testA', 'passed', 0.5),
      ];
      FakeRunner.result = runResult('failed', {error: 'Exec callback listener failed: socket closed'});
      const result = await driver.mobileRunXCTest('runner', 'aut', 'tests');
      assert.deepStrictEqual(result.results, [
        {testName: 'SuiteTests/testA', passed: true, crashed: false, status: 'passed', duration: 0.5},
      ]);
      assert.deepStrictEqual([result.passed, result.code], [false, 1]);
    });

    it('should raise a timeout error when the run timed out', async function () {
      FakeRunner.events = [finished('SuiteTests/testA', 'passed')];
      FakeRunner.result = runResult('timed_out', {testSummary: undefined});
      await assert.rejects(
        driver.mobileRunXCTest('runner', 'aut', 'tests', [], 'ui', {}, 50),
        (err: Error) => err instanceof errors.TimeoutError && /'50ms'/.test(err.message),
      );
      assert.strictEqual(FakeRunner.instances[0].options.timeoutMs, 50);
    });

    it('should propagate a missing tunnel', async function () {
      facade.getXCTestRunner.rejects(new TunnelRequiredError('XCTest', 'device-udid'));
      await assert.rejects(driver.mobileRunXCTest('runner', 'aut', 'tests'), /requires a RemoteXPC tunnel/);
      assert.strictEqual(FakeRunner.instances.length, 0);
    });
  });

  describe('listBundles', function () {
    it('should only list xctrunner bundles and apps containing an xctest bundle', async function () {
      installProxy.listApplications.resolves({
        'com.example.Runner.xctrunner': {Path: '/private/var/Runner.app'},
        'com.example.Plugin': {Path: '/private/var/Host.app/PlugIns/HostTests.xctest'},
        'com.example.App': {Path: '/private/var/App.app'},
        'com.example.NoPath': {},
      });
      assert.deepStrictEqual(await driver.execute('mobile: listXCTestBundles', []), [
        'com.example.Runner.xctrunner',
        'com.example.Plugin',
      ]);
      assert.strictEqual(facade.assertTunnelTier.calledOnceWithExactly('XCTest'), true);
      assert.strictEqual(createInstallProxy.firstCall.args[0], 'device-udid');
      assert.strictEqual(createInstallProxy.firstCall.args[1].facade, facade);
      assert.deepStrictEqual(installProxy.listApplications.firstCall.args, [
        {applicationType: 'User', returnAttributes: ['CFBundleIdentifier', 'CFBundleExecutable', 'Path']},
      ]);
      assert.strictEqual(installProxy.close.calledOnce, true);
    });

    it('should close the installation proxy when listing fails', async function () {
      installProxy.listApplications.rejects(new Error('browse failed'));
      await assert.rejects(driver.mobileListXCTestBundles(), /browse failed/);
      assert.strictEqual(installProxy.close.calledOnce, true);
    });

    it('should not open the installation proxy without a tunnel', async function () {
      facade.assertTunnelTier.rejects(new TunnelRequiredError('XCTest', 'device-udid'));
      await assert.rejects(driver.mobileListXCTestBundles(), /requires a RemoteXPC tunnel/);
      assert.strictEqual(createInstallProxy.notCalled, true);
    });
  });

  describe('mobile: installXCTestBundle', function () {
    it('should install the bundle as mobile: installApp does', async function () {
      await driver.mobileInstallXCTestBundle('/tmp/Runner.ipa');
      assert.strictEqual(facade.assertTunnelTier.calledOnceWithExactly('XCTest'), true);
      assert.strictEqual(mobileInstallApp.calledOnceWithExactly('/tmp/Runner.ipa'), true);
      assert.strictEqual(facade.assertTunnelTier.calledBefore(mobileInstallApp), true);
      // The installation proxy installs from a path on the device, so it must not get the host path
      assert.strictEqual(createInstallProxy.notCalled, true);
    });

    // mobile: installApp does not check the extension, so this is the only check
    for (const xctestApp of [
      '/tmp/RunnerTests.xctest',
      '/build/RunnerTests.xctest/',
      '/tmp/RunnerTests.XCTEST',
      'https://example.com/RunnerTests.xctest?x=1',
    ]) {
      it(`should reject the bare xctest bundle ${xctestApp} before contacting the device`, async function () {
        await assert.rejects(
          driver.mobileInstallXCTestBundle(xctestApp),
          /Bare \.xctest bundles cannot be installed; provide the runner \.app or \.ipa that contains it\./,
        );
        assert.strictEqual(facade.assertTunnelTier.notCalled, true);
        assert.strictEqual(mobileInstallApp.notCalled, true);
      });
    }

    it('should not install the bundle without a tunnel', async function () {
      facade.assertTunnelTier.rejects(new TunnelRequiredError('XCTest', 'device-udid'));
      await assert.rejects(driver.mobileInstallXCTestBundle('/tmp/Runner.ipa'), /requires a RemoteXPC tunnel/);
      assert.strictEqual(mobileInstallApp.notCalled, true);
    });

    it('should propagate an installation failure', async function () {
      mobileInstallApp.rejects(new Error('install failed'));
      await assert.rejects(driver.mobileInstallXCTestBundle('/tmp/Runner.app'), /install failed/);
    });

    for (const xctestApp of [
      '/tmp/Runner.app',
      '/tmp/Runner.ipa',
      'https://example.com/Runner.zip',
      'https://example.com/Runner.ipa?name=RunnerTests.xctest',
    ]) {
      it(`should accept ${xctestApp}`, async function () {
        await driver.mobileInstallXCTestBundle(xctestApp);
        assert.strictEqual(mobileInstallApp.calledOnceWithExactly(xctestApp), true);
      });
    }
  });
});
