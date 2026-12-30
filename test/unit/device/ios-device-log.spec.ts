import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {describe, it, beforeEach, afterEach} from 'node:test';

import type {SyslogService} from 'appium-ios-remotexpc';
import {logger} from 'appium/support.js';
import sinon from 'sinon';

import {IOSDeviceLog} from '../../../lib/device/log/ios-device-log.js';
import type {RemoteXPCFacade, RemoteXPCServices} from '../../../lib/device/remote-xpc/index.js';

class FakeSyslogService extends EventEmitter {
  private running = false;
  readonly start;
  readonly stop;

  constructor(sandbox: sinon.SinonSandbox) {
    super();
    this.start = sandbox.stub<Parameters<SyslogService['start']>, Promise<void>>().callsFake(async () => {
      this.running = true;
    });
    this.stop = sandbox.fake(async () => {
      if (this.running) {
        this.running = false;
        this.emit('stop');
      }
    });
  }

  loseConnection() {
    assert.ok(this.running);
    this.running = false;
    this.emit('error', new Error('Connection closed'));
    this.emit('stop');
  }

  holdNextStart() {
    this.start.onCall(this.start.callCount).callsFake(() => {
      this.running = true;
      return new Promise<void>((_resolve, reject) => {
        this.once('stop', () => reject(new Error('Capture stopped')));
      });
    });
  }
}

describe('IOSDeviceLog', function () {
  let sandbox: sinon.SinonSandbox;
  let clock: sinon.SinonFakeTimers;
  let service: FakeSyslogService;
  let openService: sinon.SinonStub;
  let log: IOSDeviceLog;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    service = new FakeSyslogService(sandbox);
    const serviceDescriptor = {serviceName: 'com.apple.syslog_relay.shim.remote', port: '1234'};
    openService = sandbox.stub().resolves({syslogService: service, serviceDescriptor});
    const services: Pick<RemoteXPCServices, 'startSyslogTextService'> = {startSyslogTextService: openService};
    const remoteXPCFacade = {
      requireService: (_feature, operation) => operation(services as RemoteXPCServices, {transport: 'tunnel'}),
    } as RemoteXPCFacade;
    log = new IOSDeviceLog({udid: 'udid', log: logger.getLogger('IOSDeviceLog test'), remoteXPCFacade});
  });

  afterEach(function () {
    sandbox.restore();
  });

  async function loseCapture() {
    await log.startCapture();
    service.loseConnection();
  }

  async function expectAttemptAfter(delay: number, expectedCalls: number) {
    await clock.tickAsync(delay - 1);
    assert.equal(service.start.callCount, expectedCalls - 1);
    await clock.tickAsync(1);
    assert.equal(service.start.callCount, expectedCalls);
  }

  async function expectNoMoreAttempts(expectedCalls: number) {
    assert.equal(clock.countTimers(), 0);
    await clock.tickAsync(120_000);
    assert.equal(service.start.callCount, expectedCalls);
  }

  it('keeps delivering lines after a lost connection', async function () {
    const output: string[] = [];
    log.on('output', ({message}) => output.push(message));
    await log.startCapture();
    service.emit('message', 'before');
    service.loseConnection();
    await clock.tickAsync(1000);
    assert.equal(service.start.callCount, 2);
    assert.deepEqual(service.start.secondCall.args, service.start.firstCall.args);
    service.emit('message', 'after');

    const messages = (await log.getLogs()).map(({message}) => message);
    assert.deepEqual(messages, ['before', 'after']);
    assert.deepEqual(output, messages);
  });

  it('retries with growing delays until a start succeeds', async function () {
    service.start.onSecondCall().rejects(new Error('Unavailable'));
    service.start.onThirdCall().rejects(new Error('Unavailable'));
    await loseCapture();
    await expectAttemptAfter(1000, 2);
    await expectAttemptAfter(2000, 3);
    await expectAttemptAfter(4000, 4);
    await expectNoMoreAttempts(4);
  });

  it('caps the retry delay at 30 seconds', async function () {
    await loseCapture();
    service.start.rejects(new Error('Unavailable'));
    const delays = [1000, 2000, 4000, 8000, 16000, 30000, 30000];
    for (const [index, delay] of delays.entries()) {
      await expectAttemptAfter(delay, index + 2);
    }
  });

  it('resets the delay only after a new line arrives', async function () {
    await loseCapture();
    await expectAttemptAfter(1000, 2);
    service.loseConnection();
    await expectAttemptAfter(2000, 3);
    service.emit('message', 'line');
    service.loseConnection();
    await expectAttemptAfter(1000, 4);
  });

  it('cancels a restart while waiting', async function () {
    await loseCapture();
    await clock.tickAsync(500);
    await log.stopCapture();
    assert.equal(log.isCapturing, false);
    await expectNoMoreAttempts(1);
  });

  it('stops a pending restart without retrying', async function () {
    await loseCapture();
    service.holdNextStart();
    await expectAttemptAfter(1000, 2);
    const pending = service.start.secondCall.returnValue;
    await log.stopCapture();
    assert.ok(service.stop.calledOnce);
    await assert.rejects(pending);
    assert.equal(log.isCapturing, false);
    await expectNoMoreAttempts(2);
  });

  it('does not let a stopped restart disturb a newer capture', async function () {
    await loseCapture();
    const olderService = service;
    const pending = Promise.withResolvers<void>();
    olderService.start.onSecondCall().returns(pending.promise);
    await expectAttemptAfter(1000, 2);
    await log.stopCapture();

    service = new FakeSyslogService(sandbox);
    openService.resolves({syslogService: service, serviceDescriptor: {}});
    await log.startCapture();
    pending.reject(new Error('Capture stopped'));
    await clock.tickAsync(120_000);
    assert.equal(olderService.start.callCount, 2);
    assert.equal(service.start.callCount, 1);
    assert.equal(log.isCapturing, true);
  });

  it('stops a running capture without restarting', async function () {
    await log.startCapture();
    await log.stopCapture();
    assert.ok(service.stop.calledOnce);
    assert.equal(log.isCapturing, false);
    await expectNoMoreAttempts(1);
  });

  it('rejects a failed first start without retrying', async function () {
    service.start.onFirstCall().rejects(new Error('Unavailable'));
    await assert.rejects(log.startCapture());
    assert.equal(log.isCapturing, false);
    await expectNoMoreAttempts(1);
  });

  it('does not start a capture that was stopped while the service was looked up', async function () {
    const lookup = Promise.withResolvers<unknown>();
    openService.returns(lookup.promise);
    const starting = log.startCapture();
    await log.stopCapture();
    lookup.resolve({syslogService: service, serviceDescriptor: {}});
    await assert.rejects(starting);
    assert.equal(log.isCapturing, false);
    await expectNoMoreAttempts(0);
  });

  for (const outcome of ['succeeds', 'fails'] as const) {
    it(`does not let a start that ${outcome} late replace or stop a newer capture`, async function () {
      const staleService = service;
      const lookup = Promise.withResolvers<unknown>();
      openService.returns(lookup.promise);
      const staleStart = log.startCapture();
      await log.stopCapture();

      service = new FakeSyslogService(sandbox);
      openService.resolves({syslogService: service, serviceDescriptor: {}});
      await log.startCapture();
      if (outcome === 'succeeds') {
        lookup.resolve({syslogService: staleService, serviceDescriptor: {}});
      } else {
        lookup.reject(new Error('Unavailable'));
      }
      await assert.rejects(staleStart);
      assert.equal(staleService.start.callCount, 0);
      assert.equal(service.stop.callCount, 0);
      assert.equal(log.isCapturing, true);

      await log.stopCapture();
      assert.ok(service.stop.calledOnce);
      assert.equal(log.isCapturing, false);
    });
  }

  it('does not let a start that was stopped later on stop a newer capture', async function () {
    const pending = Promise.withResolvers<void>();
    service.start.onFirstCall().returns(pending.promise);
    const staleStart = log.startCapture();
    await clock.tickAsync(0);
    assert.ok(service.start.calledOnce);
    await log.stopCapture();

    service = new FakeSyslogService(sandbox);
    openService.resolves({syslogService: service, serviceDescriptor: {}});
    await log.startCapture();
    pending.reject(new Error('Capture stopped'));
    await assert.rejects(staleStart);
    assert.equal(service.stop.callCount, 0);
    assert.equal(log.isCapturing, true);
  });

  it('only keeps the latest of two pending starts', async function () {
    const staleService = service;
    const lookup = Promise.withResolvers<unknown>();
    openService.returns(lookup.promise);
    const staleStart = log.startCapture();

    service = new FakeSyslogService(sandbox);
    openService.resolves({syslogService: service, serviceDescriptor: {}});
    await log.startCapture();
    lookup.resolve({syslogService: staleService, serviceDescriptor: {}});
    await assert.rejects(staleStart);
    assert.equal(staleService.start.callCount, 0);

    await log.stopCapture();
    assert.ok(service.stop.calledOnce);
  });

  it('keeps the same capture open while restarting', async function () {
    await loseCapture();
    assert.equal(log.isCapturing, true);
    await log.startCapture();
    assert.equal(openService.callCount, 1);
    assert.equal(service.start.callCount, 1);
    await expectAttemptAfter(1000, 2);
  });
});
