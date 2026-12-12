import assert from 'node:assert/strict';
import {describe, it, afterEach} from 'node:test';

import {listSimulators} from 'appium-ios-simulator';
import {retryInterval} from 'asyncbox';
import axios from 'axios';

import {getUICatalogSimCaps, amendCapabilities, PLATFORM_VERSION} from '../desired.js';
import {initSession, deleteSession, HOST} from '../helpers/session.js';
import {killAllSimulators} from '../helpers/simulator.js';

const CUSTOM_WDA_LOCAL_PORT = 6000;

async function getNumSims() {
  return (await listSimulators()).filter((d) => d.platform === 'iOS' && d.sdk === PLATFORM_VERSION).length;
}

// Not part of the iOS shards: these tests shut down every Simulator, including the one CI prepared
describe('XCUITestDriver', function () {
  afterEach(async function () {
    // try to get rid of the driver, so if a test fails the rest of the
    // tests aren't compromised
    await deleteSession();
  });

  it('should boot a fresh simulator on a cold start and delete it afterwards', async function () {
    await retryInterval(5, 1000, async () => {
      await killAllSimulators();
    });
    const caps = amendCapabilities(await getUICatalogSimCaps(), {
      'appium:enforceFreshSimulatorCreation': true,
    });

    const simsBefore = await getNumSims();
    await initSession(caps);
    const simsDuring = await getNumSims();
    await deleteSession();
    const simsAfter = await getNumSims();

    assert.strictEqual(simsDuring, simsBefore + 1);
    assert.strictEqual(simsAfter, simsBefore);
  });

  it('should run WebDriverAgent on the specified port', async function () {
    const caps = amendCapabilities(await getUICatalogSimCaps(), {
      'appium:wdaLocalPort': CUSTOM_WDA_LOCAL_PORT,
    });
    await initSession(caps);
    await assert.doesNotReject(axios({url: `http://${HOST}:${CUSTOM_WDA_LOCAL_PORT}/status`}));
  });
});
