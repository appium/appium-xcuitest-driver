import assert from 'node:assert/strict';
import {beforeEach, describe, it, mock} from 'node:test';

import sinon from 'sinon';

const remote = sinon.stub();
mock.module('webdriverio', {namedExports: {remote}});
mock.module('../../functional/helpers/ci.js', {namedExports: {IS_CI: true}});
const {initSession} = await import('../../functional/helpers/session.js');

const caps = {
  alwaysMatch: Object.freeze({'appium:usePreinstalledWDA': true, 'appium:wdaLaunchTimeout': 240_000}),
  firstMatch: [{}],
};
const launchError = new Error('WebDriverError: Failed to start the preinstalled WebDriverAgent in 120000 ms.');

describe('preinstalled WDA on CI', () => {
  beforeEach(() => remote.reset());

  it('splits the launch budget across two attempts after the server reports a failed launch', async () => {
    remote.onFirstCall().rejects(launchError);
    remote.onSecondCall().resolves({sessionId: 'ready'});
    const session = await initSession(caps);
    assert.equal(session.sessionId, 'ready');
    sinon.assert.calledTwice(remote);
    for (const [options] of remote.args) {
      assert.equal(options.capabilities.alwaysMatch['appium:wdaLaunchTimeout'], 120_000);
      assert.equal(options.connectionRetryCount, 0);
    }
  });

  it('propagates the second failure', async () => {
    remote.rejects(launchError);
    await assert.rejects(initSession(caps), launchError);
    sinon.assert.calledTwice(remote);
  });

  it('never repeats a request that may still be running on the server', async () => {
    const timeout = new Error('POST /session timed out');
    remote.rejects(timeout);
    await assert.rejects(initSession(caps), timeout);
    sinon.assert.calledOnce(remote);
  });

  it('leaves xcodebuild retries to the driver', async () => {
    const original = {alwaysMatch: {'appium:wdaLaunchTimeout': 240_000}, firstMatch: [{}]};
    remote.rejects(launchError);
    await assert.rejects(initSession(original), launchError);
    sinon.assert.calledOnce(remote);
    assert.equal(remote.firstCall.args[0].capabilities, original);
  });
});
