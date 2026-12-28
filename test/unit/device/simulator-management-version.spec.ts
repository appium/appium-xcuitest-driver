import assert from 'node:assert/strict';
import {beforeEach, describe, it, mock} from 'node:test';

import * as iosSimulatorModule from 'appium-ios-simulator';

interface FakeSimulator {
  udid: string;
  name: string;
  state: string;
  platform: string;
  sdk: string;
}

let simulators: FakeSimulator[] = [];

function sim(udid: string, sdk: string, name = 'iPhone 16', platform = 'iOS'): FakeSimulator {
  return {udid, name, state: 'Shutdown', platform, sdk};
}

mock.module('appium-ios-simulator', {
  namedExports: {
    ...iosSimulatorModule,
    listSimulators: async () => simulators,
    getSimulator: async (udid: string) => ({udid}),
  },
});

const {getExistingSim} = await import('../../../lib/device/simulator-management.js');

describe('getExistingSim platformVersion matching', function () {
  const driver = {log: {debug: () => {}}} as any;

  async function lookup(platformVersion: string, deviceName?: string): Promise<string | undefined> {
    const result = await getExistingSim.call(driver, {platformVersion, deviceName, platformName: 'iOS'} as any);
    return result?.udid;
  }

  beforeEach(function () {
    simulators = [];
  });

  it('matches the exact platform version', async function () {
    simulators = [sim('SIM-18-2', '18.2'), sim('SIM-18-0', '18.0')];
    assert.strictEqual(await lookup('18.0', 'iPhone 16'), 'SIM-18-0');
  });

  it('reuses a simulator when only the major version is given', async function () {
    simulators = [sim('SIM-17-5', '17.5'), sim('SIM-18-0', '18.0')];
    assert.strictEqual(await lookup('18', 'iPhone 16'), 'SIM-18-0');
  });

  it('reuses a simulator when only the major version is given and deviceName is not set', async function () {
    simulators = [sim('SIM-18-0', '18.0')];
    assert.strictEqual(await lookup('18'), 'SIM-18-0');
  });

  it('prefers the x.0 simulator when only the major version is given', async function () {
    simulators = [sim('SIM-18-2', '18.2'), sim('SIM-18-0', '18.0')];
    assert.strictEqual(await lookup('18', 'iPhone 16'), 'SIM-18-0');
  });

  it('falls back to another minor version when only the major version is given', async function () {
    simulators = [sim('SIM-17-5', '17.5'), sim('SIM-18-2', '18.2')];
    assert.strictEqual(await lookup('18', 'iPhone 16'), 'SIM-18-2');
  });

  it('reuses a simulator when the platform version includes a patch number', async function () {
    simulators = [sim('SIM-18-3', '18.3'), sim('SIM-18-4', '18.4')];
    assert.strictEqual(await lookup('18.4.1', 'iPhone 16'), 'SIM-18-4');
  });

  it('still honors deviceName', async function () {
    simulators = [sim('SIM-IPHONE', '18.0', 'iPhone 16'), sim('SIM-IPAD', '18.0', 'iPad Air')];
    assert.strictEqual(await lookup('18', 'iPad Air'), 'SIM-IPAD');
  });

  it('does not match a different version that shares the same leading digits', async function () {
    simulators = [sim('SIM-18-0', '18.0'), sim('SIM-18-10', '18.10')];
    assert.strictEqual(await lookup('1', 'iPhone 16'), undefined);
    assert.strictEqual(await lookup('18.1', 'iPhone 16'), undefined);
    assert.strictEqual(await lookup('17', 'iPhone 16'), undefined);
  });

  it('does not match simulators of another platform', async function () {
    simulators = [sim('SIM-TV', '18.0', 'Apple TV', 'tvOS')];
    assert.strictEqual(await lookup('18'), undefined);
  });
});
