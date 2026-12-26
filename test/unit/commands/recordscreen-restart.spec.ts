import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {ScreenRecorder} from '../../../lib/commands/recordscreen.js';
import {XCUITestDriver} from '../../../lib/driver.js';

describe('startRecordingScreen with a previous recording', function () {
  let sandbox: sinon.SinonSandbox;
  let driver: XCUITestDriver;
  let previous: ScreenRecorder;
  let interruptStub: sinon.SinonStub;
  let cleanupStub: sinon.SinonStub;
  let proxyStub: sinon.SinonStub;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    driver = new XCUITestDriver({} as any);
    driver._device = {udid: '00008120-0000000000000000'} as any;
    proxyStub = sandbox.stub(driver, 'proxyCommand').resolves({});
    sandbox.stub(ScreenRecorder.prototype, 'start').resolves();
    previous = new ScreenRecorder('00008120-0000000000000000', driver.log, '/tmp/appium_prev.mp4', {
      remotePort: 9100,
      remoteUrl: 'http://127.0.0.1:8100',
    });
    interruptStub = sandbox.stub(previous, 'interrupt').resolves(true);
    cleanupStub = sandbox.stub(previous, 'cleanup').resolves();
    driver._recentScreenRecorder = previous;
  });

  afterEach(function () {
    sandbox.restore();
  });

  for (const forceRestart of [false, true]) {
    for (const [key, values] of Object.entries({
      timeLimit: [-1, 0, 0.5, 4201, '2s', Infinity],
      videoQuality: ['unknown', 'constructor', '__proto__', 0, -5, 150, 1.5, ''],
      videoFps: [120, 'invalid', '-5', '1000', '15abc', 0, 15.5, ''],
    })) {
      for (const value of values) {
        it(`keeps the previous recording for invalid ${key}=${value} with forceRestart=${forceRestart}`, async function () {
          const stop = sandbox.stub(driver, 'stopRecordingScreen').resolves('');
          await assert.rejects(driver.startRecordingScreen({forceRestart, [key]: value}), {
            name: errors.InvalidArgumentError.name,
            message: new RegExp(key),
          });
          sinon.assert.notCalled(ScreenRecorder.prototype.start as sinon.SinonStub);

          sinon.assert.notCalled(stop);
          sinon.assert.notCalled(interruptStub);
          sinon.assert.notCalled(cleanupStub);
          sinon.assert.notCalled(proxyStub);
          assert.strictEqual(driver._recentScreenRecorder, previous);
        });
      }
    }
  }

  for (const [timeLimit, videoQuality, videoFps] of [
    [1, 1, 1],
    [4200, 100, 60],
  ]) {
    it(`accepts boundary values at ${videoFps} fps without resending matching settings`, async function () {
      proxyStub.resolves({mjpegServerScreenshotQuality: videoQuality, mjpegServerFramerate: videoFps});
      await driver.startRecordingScreen({forceRestart: true, timeLimit: String(timeLimit), videoQuality, videoFps});
      sinon.assert.calledOnceWithExactly(proxyStub, '/appium/settings', 'GET');
      sinon.assert.calledOnceWithExactly(ScreenRecorder.prototype.start as sinon.SinonStub, timeLimit * 1000);
    });
  }

  it('leaves both WDA settings alone for explicit nulls', async function () {
    await driver.startRecordingScreen({forceRestart: true, videoQuality: null, videoFps: null});
    sinon.assert.notCalled(proxyStub);
    sinon.assert.calledOnce(ScreenRecorder.prototype.start as sinon.SinonStub);
  });

  it('leaves a null frame rate alone while updating quality', async function () {
    proxyStub.resolves({mjpegServerScreenshotQuality: 25, mjpegServerFramerate: 30});
    await driver.startRecordingScreen({forceRestart: true, videoQuality: 50, videoFps: null});
    sinon.assert.calledWithExactly(proxyStub, '/appium/settings', 'POST', {
      settings: {mjpegServerScreenshotQuality: 50},
    });
  });

  it('leaves a null quality alone while applying the default for an omitted frame rate', async function () {
    proxyStub.resolves({mjpegServerScreenshotQuality: 75, mjpegServerFramerate: 30});
    await driver.startRecordingScreen({forceRestart: true, videoQuality: null});
    sinon.assert.calledWithExactly(proxyStub, '/appium/settings', 'POST', {
      settings: {mjpegServerFramerate: 10},
    });
  });

  it('still applies both defaults for omitted options', async function () {
    proxyStub.resolves({mjpegServerScreenshotQuality: 75, mjpegServerFramerate: 30});
    await driver.startRecordingScreen({forceRestart: true});
    sinon.assert.calledWithExactly(proxyStub, '/appium/settings', 'POST', {
      settings: {mjpegServerScreenshotQuality: 25, mjpegServerFramerate: 10},
    });
  });

  it('only updates changed settings on a valid restart', async function () {
    proxyStub.onFirstCall().resolves({mjpegServerScreenshotQuality: 25, mjpegServerFramerate: 15});
    await driver.startRecordingScreen({forceRestart: true, videoQuality: 'high', videoFps: '15'});

    sinon.assert.calledWithExactly(proxyStub, '/appium/settings', 'POST', {
      settings: {mjpegServerScreenshotQuality: 75},
    });
  });

  it('should terminate the running recording before deleting its file', async function () {
    await driver.startRecordingScreen({forceRestart: true});
    assert.strictEqual(interruptStub.calledOnceWithExactly(true), true);
    assert.strictEqual(cleanupStub.calledOnce, true);
    assert.strictEqual(interruptStub.calledBefore(cleanupStub), true);
    assert.notStrictEqual(driver._recentScreenRecorder, previous);
  });

  it('should not start a new recording if the running one cannot be stopped', async function () {
    interruptStub.resolves(false);
    await assert.rejects(driver.startRecordingScreen({forceRestart: true}), /Unable to stop screen recording process/);
    assert.strictEqual(cleanupStub.called, false);
    assert.strictEqual((ScreenRecorder.prototype.start as sinon.SinonStub).called, false);
    assert.strictEqual(driver._recentScreenRecorder, previous);
  });

  it('should stop the running recording on a retry after a failed stop', async function () {
    interruptStub.onFirstCall().resolves(false);
    interruptStub.onSecondCall().resolves(true);
    await assert.rejects(driver.startRecordingScreen({forceRestart: true}), /Unable to stop screen recording process/);
    await driver.startRecordingScreen({forceRestart: true});
    assert.strictEqual(interruptStub.callCount, 2);
    assert.strictEqual(cleanupStub.calledOnce, true);
    assert.notStrictEqual(driver._recentScreenRecorder, previous);
  });
});

describe('ScreenRecorder.interrupt', function () {
  it('should keep the process after a failed stop so it can be stopped later', async function () {
    const recorder = new ScreenRecorder('00008120-0000000000000000', new XCUITestDriver({} as any).log, '/tmp/x.mp4', {
      remotePort: 9100,
      remoteUrl: 'http://127.0.0.1:8100',
    });
    const stop = sinon.createSandbox().stub();
    stop.onFirstCall().rejects(new Error('kill failed'));
    stop.onSecondCall().rejects(new Error('kill failed'));
    const mainProcess = {isRunning: true, stop};
    stop.onThirdCall().callsFake(async () => {
      mainProcess.isRunning = false;
    });
    (recorder as any).mainProcess = mainProcess;

    assert.strictEqual(await recorder.interrupt(true), false);
    assert.strictEqual((recorder as any).mainProcess, mainProcess);

    assert.strictEqual(await recorder.interrupt(true), true);
    assert.strictEqual(stop.callCount, 3);
    assert.deepStrictEqual(stop.args, [['SIGTERM'], ['SIGKILL'], ['SIGTERM']]);
    assert.strictEqual((recorder as any).mainProcess, null);
  });
});
