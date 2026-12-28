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
let createdVersions: string[] = [];

function sim(udid: string, sdk: string, name = 'iPhone 16', platform = 'iOS'): FakeSimulator {
  return {udid, name, state: 'Shutdown', platform, sdk};
}

mock.module('appium-ios-simulator', {
  namedExports: {
    ...iosSimulatorModule,
    listSimulators: async () => simulators,
    createSimulator: async (_name: string, _deviceName: string, platformVersion: string) => {
      createdVersions.push(platformVersion);
      return 'NEW-SIM';
    },
    getSimulator: async (udid: string) => ({udid}),
  },
});

const {createSim, getExistingSim} = await import('../../../lib/device/simulator-management.js');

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

  it('falls back to the lowest minor version, whatever the listing order is', async function () {
    simulators = [sim('SIM-18-10', '18.10'), sim('SIM-18-5', '18.5'), sim('SIM-18-2', '18.2')];
    assert.strictEqual(await lookup('18', 'iPhone 16'), 'SIM-18-2');
    assert.strictEqual(await lookup('18'), 'SIM-18-2');
  });

  it('compares minor versions as numbers', async function () {
    simulators = [sim('SIM-18-10', '18.10'), sim('SIM-18-9', '18.9')];
    assert.strictEqual(await lookup('18', 'iPhone 16'), 'SIM-18-9');
  });

  it('keeps the listing order for simulators of the same version', async function () {
    simulators = [sim('SIM-B', '18.2', 'iPhone 16 Pro'), sim('SIM-A', '18.2', 'iPhone 16')];
    assert.strictEqual(await lookup('18'), 'SIM-B');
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

describe('createSim runtime version', function () {
  const driver = {log: {debug: () => {}}} as any;

  beforeEach(function () {
    createdVersions = [];
  });

  for (const [platformVersion, expected] of [
    ['18.4.1', '18.4'],
    ['18.10.2', '18.10'],
    ['18.4', '18.4'],
    ['18', '18'],
  ]) {
    it(`is ${expected} for platformVersion ${platformVersion}`, async function () {
      const result = await createSim.call(driver, {
        platformVersion,
        deviceName: 'iPhone 16',
        platformName: 'iOS',
      } as any);
      assert.strictEqual(result.udid, 'NEW-SIM');
      assert.deepStrictEqual(createdVersions, [expected]);
    });
  }
});

describe('createSim without deviceName', function () {
  const driver = {log: {debug: () => {}}} as any;

  beforeEach(function () {
    simulators = [
      sim('SIM-17-5', '17.5', 'iPhone 15'),
      sim('SIM-18-2', '18.2', 'iPhone 16'),
      sim('SIM-18-4', '18.4', 'iPhone 16 Pro'),
      sim('SIM-TV', '18.2', 'Apple TV', 'tvOS'),
    ];
  });

  for (const [platformVersion, expected] of [
    ['18', 'iPhone 16, iPhone 16 Pro'],
    ['18.4.1', 'iPhone 16 Pro'],
    ['18.2', 'iPhone 16'],
    [undefined, 'iPhone 15, iPhone 16, iPhone 16 Pro'],
  ]) {
    it(`lists the available device names for platformVersion ${platformVersion}`, async function () {
      await assert.rejects(createSim.call(driver, {platformVersion, platformName: 'iOS'} as any), (err: Error) => {
        assert.strictEqual(err.message.split('Currently available device names: ')[1], expected);
        return true;
      });
    });
  }
});
