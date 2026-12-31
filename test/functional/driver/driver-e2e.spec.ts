import assert from 'node:assert/strict';
import {describe, it, afterEach} from 'node:test';

import {listSimulators} from 'appium-ios-simulator';
import {retryInterval} from 'asyncbox';

import {getUICatalogSimCaps, amendCapabilities, PLATFORM_VERSION} from '../desired.js';
import {ciSkip} from '../helpers/ci.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';
import {killAllSimulators} from '../helpers/simulator.js';

async function getNumSims() {
  return (await listSimulators()).filter((d) => d.platform === 'iOS' && d.sdk === PLATFORM_VERSION).length;
}

// Simulator lifecycle tests: they shut down every Simulator and create/boot new ones, so they are
// local-only (CI simulators are prepared, slimmed and shared by the whole job)
describe('XCUITestDriver - simulator lifecycle', {skip: ciSkip('simulator lifecycle is too slow on CI')}, function () {
  afterEach(async function () {
    // try to get rid of the driver, so if a test fails the rest of the
    // tests aren't compromised
    await deleteSession();
  });

  it('should boot a fresh simulator on a cold start and delete it afterwards', SESSION_TEST_OPTIONS, async function () {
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
});
