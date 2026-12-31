import {describe, it, before, beforeEach, afterEach} from 'node:test';

import {WATCHOS_CAPS, WATCHOS_DEVICE_NAME} from '../desired.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';
import {getTargetDevice} from '../helpers/simulator.js';

describe('watchOS', function () {
  let baseCaps: Record<string, any>;
  let udid: string;

  before(async function () {
    udid = await getTargetDevice(WATCHOS_DEVICE_NAME);
  });

  beforeEach(function () {
    baseCaps = {...WATCHOS_CAPS, udid};
  });

  afterEach(async function () {
    await deleteSession();
  });

  it('should launch com.apple.NanoSettings', SESSION_TEST_OPTIONS, async function () {
    const driver = await initSession(baseCaps);
    await driver.$('~General').waitForExist({timeout: 30000});
  });
});
