import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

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
    for (const [key, value] of Object.entries({timeLimit: -1, videoQuality: 'unknown', videoFps: 'invalid'})) {
      it(`keeps the previous recording for invalid ${key} with forceRestart=${forceRestart}`, async function () {
        const stop = sandbox.stub(driver, 'stopRecordingScreen').resolves('');
        await assert.rejects(driver.startRecordingScreen({forceRestart, [key]: value}), new RegExp(key));

        sinon.assert.notCalled(stop);
        sinon.assert.notCalled(interruptStub);
        sinon.assert.notCalled(cleanupStub);
        sinon.assert.notCalled(proxyStub);
        assert.strictEqual(driver._recentScreenRecorder, previous);
      });
    }
  }

  it('only updates changed settings on a valid restart', async function () {
    proxyStub.onFirstCall().resolves({mjpegServerScreenshotQuality: 25, mjpegServerFramerate: 15});
    await driver.startRecordingScreen({forceRestart: true, videoQuality: 'high', videoFps: '15'});

    sinon.assert.calledWithExactly(proxyStub, '/appium/settings', 'POST', {
      settings: {mjpegServerScreenshotQuality: 75, mjpegServerFramerate: undefined},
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
