import assert from 'node:assert/strict';
import {chmod, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, it, type TestContext} from 'node:test';

import {WebDriverAgent} from 'appium-webdriveragent';
import sinon from 'sinon';

import {matchesWdaBundle} from '../../../lib/commands/wda/same-wda-bundle.js';
import {XCUITestDriver} from '../../../lib/driver.js';

async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wda-install-'));
  t.after(async () => await rm(root, {recursive: true, force: true}));
  const candidate = path.join(root, 'candidate.app');
  const installed = path.join(root, 'installed.app');
  const id = 'example.Runner.xctrunner';
  for (const bundle of [candidate, installed]) {
    await mkdir(path.join(bundle, 'PlugIns'), {recursive: true});
    await writeFile(path.join(bundle, 'Info.plist'), 'manifest');
    await writeFile(path.join(bundle, 'PlugIns', 'binary'), 'abc');
  }

  const driver = new XCUITestDriver({} as any);
  const opts = {udid: 'test', platformVersion: '18.0', usePreinstalledWDA: true, prebuiltWDAPath: candidate};
  const device = {
    udid: opts.udid,
    getUserInstalledBundleIdsByBundleName: sinon.stub().resolves([id]),
    getAppContainer: sinon.stub().resolves(installed),
    isAppInstalled: sinon.stub().resolves(true),
    removeApp: sinon.stub().resolves(),
    installApp: sinon.stub().resolves(),
  };
  Object.assign(driver.opts, opts);
  driver.sessionId = 'test';
  driver._device = device as any;
  const launch = sinon.stub().resolves();
  driver._wda = new WebDriverAgent({
    device,
    ...opts,
    hostOps: {simulator: {launchPreinstalled: launch, terminate: sinon.stub().resolves()}},
  });
  sinon.stub(driver.deviceConnectionsFactory, 'requestConnection').resolves();
  sinon.stub(driver.wda, 'cleanupObsoleteProcesses').resolves();
  sinon.stub(driver.wda, 'isSourceFresh').resolves(true);
  sinon.stub(driver.appInfosCache, 'extractBundleId').resolves(id);
  sinon.stub(driver.wda as any, 'getStatus').resolves({build: {version: 'test'}});
  t.after(() => driver.wda.releaseProxies());
  sinon.stub(driver, 'proxyCommand').resolves();
  return {driver, device, launch, installed, candidate, id};
}

describe('preinstalled Simulator WDA', function () {
  it('allows only the Simulator mode change on embedded binaries', {skip: process.platform === 'win32'}, async (t) => {
    const {candidate, installed} = await fixture(t);
    for (const relative of ['Frameworks/F.framework/F', 'Frameworks/lib.dylib', 'PlugIns/R.xctest/R']) {
      for (const root of [candidate, installed]) {
        const file = path.join(root, relative);
        await mkdir(path.dirname(file), {recursive: true});
        await writeFile(file, 'same');
        await chmod(file, root === candidate ? 0o755 : 0o644);
      }
    }
    assert.equal(await matchesWdaBundle(candidate, installed), true);
    assert.equal(await matchesWdaBundle(installed, candidate), false);
    const plugin = path.join(installed, 'PlugIns/R.xctest/R');
    await writeFile(plugin, 'diff');
    assert.equal(await matchesWdaBundle(candidate, installed), false);
    await writeFile(plugin, 'same');
    await chmod(plugin, 0o600);
    assert.equal(await matchesWdaBundle(candidate, installed), false);
    await chmod(plugin, 0o644);
    for (const root of [candidate, installed]) {
      await writeFile(path.join(root, 'Runner'), 'same', {mode: root === candidate ? 0o755 : 0o644});
    }
    assert.equal(await matchesWdaBundle(candidate, installed), false);
  });

  it('keeps an identical bundle, cleans up other runners and still launches WDA', async function (t) {
    const {driver, device, launch, id} = await fixture(t);
    device.getUserInstalledBundleIdsByBundleName.resolves([id, 'another.runner']);
    await driver.startWda();
    sinon.assert.calledOnceWithExactly(device.getAppContainer, id, 'app');
    sinon.assert.calledOnceWithExactly(device.removeApp, 'another.runner');
    sinon.assert.notCalled(device.installApp);
    sinon.assert.calledOnce(launch);
    assert.equal(driver.wda.updatedWDABundleId, 'example.Runner');
  });

  for (const reason of ['changed', 'extra', 'unknown', 'useNewWDA', 'fullReset'] as const) {
    it(`installs the requested bundle for ${reason}`, async function (t) {
      const {driver, device, launch, installed, candidate, id} = await fixture(t);
      if (reason === 'changed') {
        await writeFile(path.join(installed, 'PlugIns', 'binary'), 'xyz');
      } else if (reason === 'extra') {
        await writeFile(path.join(installed, 'extra'), '');
      } else if (reason === 'unknown') {
        device.getAppContainer.rejects(new Error('No container'));
      } else {
        driver.opts[reason] = true;
      }
      await driver.startWda();
      sinon.assert.calledOnceWithExactly(device.removeApp, id);
      sinon.assert.calledOnceWithExactly(device.installApp, candidate);
      sinon.assert.callOrder(device.removeApp, device.installApp, launch);
    });
  }
});
