import assert from 'node:assert/strict';
import {unlinkSync} from 'node:fs';
import path from 'node:path';
import {describe, it, beforeEach, afterEach} from 'node:test';

import type {Simulator} from 'appium-ios-simulator';
import {fs, logger, tempDir} from 'appium/support.js';
import sinon from 'sinon';

import {CrashReportsClient} from '../../../lib/device/crash-reports-client.js';
import {IOSCrashLog} from '../../../lib/device/log/ios-crash-log.js';

describe('IOSCrashLog', function () {
  let sandbox: sinon.SinonSandbox;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('keeps collecting real device crash reports after one fails to export', async function () {
    const client = {
      listCrashes: sandbox.stub(),
      exportCrash: sandbox.stub(),
      close: sandbox.stub().resolves(),
    };
    client.listCrashes.onFirstCall().resolves([]);
    client.listCrashes.resolves(['a.ips', 'b.ips']);
    client.exportCrash.withArgs('a.ips').rejects(new Error('Remote path does not exist'));
    client.exportCrash
      .withArgs('b.ips')
      .callsFake(async (name: string, dst: string) => await fs.writeFile(path.join(dst, name), 'b crash', 'utf8'));
    sandbox.stub(CrashReportsClient, 'create').resolves(client as unknown as CrashReportsClient);

    const crashLog = new IOSCrashLog({udid: 'udid', log: logger.getLogger('IOSCrashLog test')});
    await crashLog.startCapture();
    const messages = (await crashLog.getLogs()).map(({message}) => message);
    assert.deepStrictEqual(messages, ['b crash']);
    assert.deepStrictEqual(await crashLog.getLogs(), []);
    assert.strictEqual(client.exportCrash.withArgs('a.ips').callCount, 1);
  });

  it('delivers each remaining Simulator report once if a file disappears during the poll', async function () {
    const tmpRoot = await tempDir.openDir();
    try {
      sandbox.stub(process.env, 'HOME').value(tmpRoot);
      const reportsRoot = path.join(tmpRoot, 'Library', 'Logs', 'DiagnosticReports');
      await fs.mkdirp(reportsRoot);
      const udid = 'C0FFEE00-0000-4000-8000-000000000000';
      const crashLog = new IOSCrashLog({sim: {udid} as Simulator, log: logger.getLogger('IOSCrashLog test')});
      await crashLog.startCapture();
      const files = ['a.ips', 'b.ips', 'c.ips'].map((name) => path.join(reportsRoot, name));
      for (const file of files) {
        await fs.writeFile(file, `${path.basename(file)} ${udid}`, 'utf8');
      }
      // Fix the listing order for this poll only. All three files pass the UDID filter.
      sandbox.stub(fs, 'glob').callThrough().onFirstCall().resolves(files);
      const emitted: string[] = [];
      crashLog.on('output', ({message}) => emitted.push(message));
      crashLog.once('output', () => unlinkSync(files[1]));

      const expected = [`a.ips ${udid}`, `c.ips ${udid}`];
      assert.deepStrictEqual(
        (await crashLog.getLogs()).map(({message}) => message),
        expected,
      );
      assert.deepStrictEqual(await crashLog.getLogs(), []);
      assert.deepStrictEqual(emitted, expected);
    } finally {
      await fs.rimraf(tmpRoot);
    }
  });

  it('retries only the report that failed to read on the next poll', async function () {
    const client = {
      listCrashes: sandbox.stub().resolves(['a.ips', 'b.ips', 'c.ips']),
      exportCrash: sandbox.stub().callsFake(async (name: string, dst: string) => {
        await fs.writeFile(path.join(dst, name), name, 'utf8');
      }),
      close: sandbox.stub().resolves(),
    };
    client.listCrashes.onFirstCall().resolves([]);
    sandbox.stub(CrashReportsClient, 'create').resolves(client as unknown as CrashReportsClient);
    const crashLog = new IOSCrashLog({udid: 'udid', log: logger.getLogger('IOSCrashLog test')});
    await crashLog.startCapture();
    sandbox
      .stub(fs, 'readFile')
      .callThrough()
      .onSecondCall()
      .rejects(Object.assign(new Error('I/O error'), {code: 'EIO'}));

    const poll = async () => (await crashLog.getLogs()).map(({message}) => message);
    assert.deepStrictEqual(await poll(), ['a.ips', 'c.ips']);
    assert.deepStrictEqual(await poll(), ['b.ips']);
    assert.deepStrictEqual(await poll(), []);
  });

  it('does not replay a known Simulator report after a failed UDID check', async function () {
    const tmpRoot = await tempDir.openDir();
    try {
      sandbox.stub(process.env, 'HOME').value(tmpRoot);
      const reportsRoot = path.join(tmpRoot, 'Library', 'Logs', 'DiagnosticReports');
      await fs.mkdirp(reportsRoot);
      const udid = 'C0FFEE00-0000-4000-8000-000000000000';
      const known = path.join(reportsRoot, 'known.ips');
      const baseline = path.join(reportsRoot, 'baseline.ips');
      await fs.writeFile(known, `known ${udid}`, 'utf8');
      await fs.writeFile(baseline, `baseline ${udid}`, 'utf8');
      const openReport = sandbox.stub(fs, 'createReadStream').callThrough();
      openReport.withArgs(baseline).onFirstCall().throws(new Error('EIO'));
      const crashLog = new IOSCrashLog({sim: {udid} as Simulator, log: logger.getLogger('IOSCrashLog test')});
      await crashLog.startCapture();
      await fs.writeFile(path.join(reportsRoot, 'new.ips'), `new ${udid}`, 'utf8');
      openReport.withArgs(known).onSecondCall().throws(new Error('EIO'));

      assert.deepStrictEqual(
        (await crashLog.getLogs()).map(({message}) => message),
        [`new ${udid}`],
      );
      assert.deepStrictEqual(await crashLog.getLogs(), []);
    } finally {
      await fs.rimraf(tmpRoot);
    }
  });

  it('finds a new Simulator crash report listed before the last 20 known ones', async function () {
    const tmpRoot = await tempDir.openDir();
    try {
      sandbox.stub(process.env, 'HOME').value(tmpRoot);
      const reportsRoot = path.join(tmpRoot, 'Library', 'Logs', 'DiagnosticReports');
      await fs.mkdirp(reportsRoot);
      const udid = 'C0FFEE00-0000-4000-8000-000000000000';
      for (let i = 10; i <= 30; i++) {
        await fs.writeFile(path.join(reportsRoot, `Zeta-2026-10-11-1200${i}.ips`), udid, 'utf8');
      }

      const crashLog = new IOSCrashLog({sim: {udid} as Simulator, log: logger.getLogger('IOSCrashLog test')});
      await crashLog.startCapture();
      await fs.writeFile(path.join(reportsRoot, 'Alpha-2026-10-11-130000.ips'), `Alpha ${udid}`, 'utf8');
      const messages = (await crashLog.getLogs()).map(({message}) => message);
      assert.deepStrictEqual(messages, [`Alpha ${udid}`]);
    } finally {
      await fs.rimraf(tmpRoot);
    }
  });
});
