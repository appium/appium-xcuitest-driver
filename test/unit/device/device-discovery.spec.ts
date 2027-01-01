import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';

import * as iosSimulatorModule from 'appium-ios-simulator';

import type {XCUITestDriverOpts} from '../../../lib/capabilities/types.js';
import type {DeviceDiscoveryResult} from '../../../lib/device/device-discovery.js';
import * as realDeviceManagementModule from '../../../lib/device/real-device-management.js';
import * as simulatorManagementModule from '../../../lib/device/simulator-management.js';
import * as xcodeHelpersModule from '../../../lib/utils/index.js';

const DEVICE_DISCOVERY_PATH = '../../../lib/device/device-discovery.js';

let connectedDevices: string[] = [];
let connectedDevicesRequests = 0;
let simulatorUdidCaseOverride: string | undefined;
let simulatorPlatform = 'iOS';
let getSimulatorImpl: (udid: string) => Promise<any> = async () => {
  throw new Error('No simulator with such udid');
};

mock.module('appium-ios-simulator', {
  namedExports: {
    ...iosSimulatorModule,
    getSimulator: async (udid: string) => await getSimulatorImpl(udid),
  },
});
mock.module('../../../lib/device/real-device-management.js', {
  namedExports: {
    ...realDeviceManagementModule,
    getConnectedDevices: async () => {
      connectedDevicesRequests++;
      return connectedDevices;
    },
  },
});
mock.module('../../../lib/utils/index.js', {
  namedExports: {
    ...xcodeHelpersModule,
    getAndCheckIosSdkVersion: async () => '18.0',
  },
});
mock.module('../../../lib/device/simulator-management.js', {
  namedExports: {
    ...simulatorManagementModule,
    findSimulatorByUdid: async () =>
      simulatorUdidCaseOverride ? {udid: simulatorUdidCaseOverride, platform: simulatorPlatform} : undefined,
  },
});

const {DeviceDiscovery} = await import(DEVICE_DISCOVERY_PATH);

function createDiscovery(
  driverOpts: XCUITestDriverOpts,
  warn: (msg: string) => void = () => {},
  configOverrides: Record<string, unknown> = {},
) {
  return new DeviceDiscovery({
    driverOpts,
    log: {
      info: () => {},
      debug: () => {},
      warn,
      errorWithException: (msg: string) => new Error(msg),
    },
    detectUdid: async () => {
      throw new Error('Should not be called');
    },
    getExistingSimulator: async () => null,
    createSimulator: async () => {
      throw new Error('Should not be called');
    },
    ...configOverrides,
  });
}

async function withPlatform<T>(platform: NodeJS.Platform, fn: () => Promise<T>): Promise<T> {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', {value: platform});
  try {
    return await fn();
  } finally {
    if (original) {
      Object.defineProperty(process, 'platform', original);
    }
  }
}

describe('device discovery', function () {
  describe('explicit udid', function () {
    beforeEach(function () {
      connectedDevicesRequests = 0;
    });

    it('matches a connected real device whose udid differs only by letter case', async function () {
      connectedDevices = ['9A7D25307EE8ABD1A0B3C4D5E6F70819AABBCCDD'];
      const udid = '9a7d25307ee8abd1a0b3c4d5e6f70819aabbccdd';
      const result = await createDiscovery({udid, platformVersion: '18.0'} as XCUITestDriverOpts).determine();
      assert.strictEqual(result.realDevice, true);
      assert.strictEqual(result.udid, udid);
    });

    it('resolves a simulator udid capability that differs only by letter case', async function () {
      connectedDevices = [];
      simulatorUdidCaseOverride = '9A7D25307EE8ABD1A0B3C4D5E6F70819AABBCCDD';
      let requestedUdid: string | undefined;
      getSimulatorImpl = async (udid: string) => {
        requestedUdid = udid;
        return {udid, getPlatformVersion: async () => '18.0'};
      };
      const udid = '9a7d25307ee8abd1a0b3c4d5e6f70819aabbccdd';
      const result = await withPlatform<DeviceDiscoveryResult>('darwin', () =>
        createDiscovery({udid, platformVersion: '18.0'} as XCUITestDriverOpts).determine(),
      );
      assert.strictEqual(result.realDevice, false);
      assert.strictEqual(requestedUdid, simulatorUdidCaseOverride);
      assert.strictEqual(connectedDevicesRequests, 0);
      // the value returned/stored is still the caller's original casing
      assert.strictEqual(result.udid, udid);

      getSimulatorImpl = async () => {
        throw new Error('No simulator with such udid');
      };
      simulatorUdidCaseOverride = undefined;
    });

    describe('simulator platform', function () {
      const udid = '9a7d25307ee8abd1a0b3c4d5e6f70819aabbccdd';

      beforeEach(function () {
        connectedDevices = [];
        simulatorUdidCaseOverride = udid;
        getSimulatorImpl = async (u: string) => ({udid: u, getPlatformVersion: async () => '18.0'});
      });

      afterEach(function () {
        simulatorUdidCaseOverride = undefined;
        simulatorPlatform = 'iOS';
        getSimulatorImpl = async () => {
          throw new Error('No simulator with such udid');
        };
      });

      it('warns, but still uses the simulator, when its platform differs from platformName', async function () {
        simulatorPlatform = 'tvOS';
        const warnings: string[] = [];
        const result = await withPlatform<DeviceDiscoveryResult>('darwin', () =>
          createDiscovery(
            {udid, platformName: 'iOS', platformVersion: '18.0'} as XCUITestDriverOpts,
            (msg) => void warnings.push(msg),
          ).determine(),
        );
        assert.strictEqual(result.realDevice, false);
        assert.strictEqual(warnings.length, 1);
        assert.match(warnings[0], /tvOS simulator.*platformName capability resolves to 'iOS'/);
      });

      it('does not warn when the platforms match', async function () {
        simulatorPlatform = 'tvOS';
        const warnings: string[] = [];
        await withPlatform<DeviceDiscoveryResult>('darwin', () =>
          createDiscovery(
            {udid, platformName: 'tvOS', platformVersion: '18.0'} as XCUITestDriverOpts,
            (msg) => void warnings.push(msg),
          ).determine(),
        );
        assert.deepStrictEqual(warnings, []);
      });
    });

    it('rejects a udid that is neither a simulator nor a connected real device', async function () {
      connectedDevices = ['OTHER'];
      await assert.rejects(
        createDiscovery({udid: 'MISSING', platformVersion: '18.0'} as XCUITestDriverOpts).determine(),
        /Unknown device or simulator UDID: 'MISSING'/,
      );
    });

    it('does not check the real devices when webDriverAgentUrl is set', async function () {
      connectedDevices = [];
      const result = await createDiscovery({
        udid: 'REAL',
        platformVersion: '18.0',
        webDriverAgentUrl: 'http://localhost:8100',
      } as XCUITestDriverOpts).determine();
      assert.strictEqual(result.realDevice, true);
      assert.strictEqual(connectedDevicesRequests, 0);
    });

    it('does not look for simulators on non-macOS hosts', async function () {
      let simulatorRequested = false;
      getSimulatorImpl = async () => {
        simulatorRequested = true;
        throw new Error('No simulator with such udid');
      };
      connectedDevices = ['REAL'];
      const result = await withPlatform<DeviceDiscoveryResult>('linux', () =>
        createDiscovery({udid: 'REAL', platformVersion: '18.0'} as XCUITestDriverOpts).determine(),
      );
      assert.strictEqual(result.realDevice, true);
      assert.strictEqual(simulatorRequested, false);
    });
  });

  describe('no udid', function () {
    const simulator = {udid: 'SIM-UDID', getPlatformVersion: async () => '18.0'};

    for (const enforceFreshSimulatorCreation of [true, false]) {
      it(`${
        enforceFreshSimulatorCreation ? 'creates a new' : 'reuses the existing'
      } simulator if enforceFreshSimulatorCreation is ${enforceFreshSimulatorCreation}`, async function () {
        const calls: string[] = [];
        const result = await withPlatform<DeviceDiscoveryResult>('darwin', () =>
          createDiscovery({enforceFreshSimulatorCreation, platformVersion: '18.0'} as XCUITestDriverOpts, undefined, {
            getExistingSimulator: async () => (calls.push('getExistingSimulator'), simulator),
            createSimulator: async () => (calls.push('createSimulator'), {...simulator, udid: 'NEW-UDID'}),
          }).determine(),
        );
        assert.strictEqual(result.realDevice, false);
        if (enforceFreshSimulatorCreation) {
          assert.deepStrictEqual(calls, ['createSimulator']);
          assert.strictEqual(result.udid, 'NEW-UDID');
        } else {
          assert.deepStrictEqual(calls, ['getExistingSimulator']);
          assert.strictEqual(result.udid, 'SIM-UDID');
        }
        // the driver deletes only the simulators it has created
        assert.strictEqual(result.createdSimulator, enforceFreshSimulatorCreation);
      });
    }
  });

  describe('automatic udid without a connected real device', function () {
    const existingSimulator = {udid: 'SIM-18-2', getPlatformVersion: async () => '18.2'};
    const newSimulator = {udid: 'NEW-UDID', getPlatformVersion: async () => '18.2'};

    async function discover(
      enforceFreshSimulatorCreation: boolean,
      existing: typeof existingSimulator | null,
      calls: string[],
    ): Promise<DeviceDiscoveryResult> {
      return await withPlatform<DeviceDiscoveryResult>('darwin', () =>
        createDiscovery(
          {
            udid: 'auto',
            platformVersion: '18',
            deviceName: 'iPhone 16',
            enforceFreshSimulatorCreation,
          } as XCUITestDriverOpts,
          undefined,
          {
            detectUdid: async () => {
              throw new Error('No real devices');
            },
            getExistingSimulator: async () => (calls.push('getExistingSimulator'), existing),
            createSimulator: async () => (calls.push('createSimulator'), newSimulator),
          },
        ).determine(),
      );
    }

    it('creates a new simulator if enforceFreshSimulatorCreation is true', async function () {
      const calls: string[] = [];
      const result = await discover(true, existingSimulator, calls);
      // the existing simulator is not even looked up
      assert.deepStrictEqual(calls, ['createSimulator']);
      assert.strictEqual(result.udid, 'NEW-UDID');
      assert.strictEqual(result.realDevice, false);
      // the driver deletes only the simulators it has created
      assert.strictEqual(result.createdSimulator, true);
    });

    it('reuses the existing simulator if enforceFreshSimulatorCreation is false', async function () {
      const calls: string[] = [];
      const result = await discover(false, existingSimulator, calls);
      assert.deepStrictEqual(calls, ['getExistingSimulator']);
      assert.strictEqual(result.udid, 'SIM-18-2');
      assert.strictEqual(result.createdSimulator, false);
    });

    it('fails without creating a simulator if none exists and enforceFreshSimulatorCreation is false', async function () {
      const calls: string[] = [];
      await assert.rejects(discover(false, null, calls));
      assert.deepStrictEqual(calls, ['getExistingSimulator']);
    });
  });

  describe('simulator whose version cannot be read', function () {
    const versionError = new Error('CoreSimulator is not available');
    const autoUdid = {
      udid: 'auto',
      detectUdid: async () => {
        throw new Error('No real devices');
      },
    };

    function createSimulatorStub(
      getPlatformVersion: () => Promise<string> = async () => {
        throw versionError;
      },
      deleteImpl: () => Promise<void> = async () => {},
    ) {
      const simulator = {
        udid: 'SIM-UDID',
        deleteCalls: 0,
        getPlatformVersion,
        delete: async () => {
          simulator.deleteCalls++;
          await deleteImpl();
        },
      };
      return simulator;
    }

    async function discover(
      driverOpts: Partial<XCUITestDriverOpts>,
      configOverrides: Record<string, unknown>,
      warn?: (msg: string) => void,
    ): Promise<DeviceDiscoveryResult> {
      return await withPlatform<DeviceDiscoveryResult>('darwin', () =>
        createDiscovery(
          {platformVersion: '18', deviceName: 'iPhone 16', ...driverOpts} as XCUITestDriverOpts,
          warn,
          configOverrides,
        ).determine(),
      );
    }

    for (const {udid, ...configOverrides} of [{udid: undefined}, autoUdid]) {
      const title = udid ? `udid is ${udid}` : 'there is no udid';

      it(`is deleted once if it was created and ${title}`, async function () {
        const simulator = createSimulatorStub();
        await assert.rejects(
          discover(
            {udid, enforceFreshSimulatorCreation: true},
            {...configOverrides, createSimulator: async () => simulator},
          ),
          (err) => err === versionError,
        );
        assert.strictEqual(simulator.deleteCalls, 1);
      });

      it(`is never deleted if it was reused and ${title}`, async function () {
        const simulator = createSimulatorStub();
        await assert.rejects(
          discover({udid}, {...configOverrides, getExistingSimulator: async () => simulator}),
          (err) => err === versionError,
        );
        assert.strictEqual(simulator.deleteCalls, 0);
      });
    }

    it('still fails with the version error if the created simulator cannot be deleted', async function () {
      const warnings: string[] = [];
      const simulator = createSimulatorStub(undefined, async () => {
        throw new Error('Cannot delete');
      });
      await assert.rejects(
        discover({}, {createSimulator: async () => simulator}, (msg) => void warnings.push(msg)),
        (err) => err === versionError,
      );
      assert.strictEqual(simulator.deleteCalls, 1);
      assert.strictEqual(warnings.length, 1);
    });

    it('is not deleted by the discovery if the version of the created simulator is read', async function () {
      const simulator = createSimulatorStub(async () => '18.2');
      const result = await discover({}, {createSimulator: async () => simulator});
      // the driver deletes it when the session ends
      assert.strictEqual(result.createdSimulator, true);
      assert.strictEqual(simulator.deleteCalls, 0);
    });
  });

  describe('platformVersion of the result', function () {
    const simulatorOf = (version: string) => ({udid: 'SIM-UDID', getPlatformVersion: async () => version});

    async function discover(
      driverOpts: Partial<XCUITestDriverOpts>,
      configOverrides: Record<string, unknown>,
    ): Promise<DeviceDiscoveryResult> {
      return await withPlatform<DeviceDiscoveryResult>('darwin', () =>
        createDiscovery(driverOpts as XCUITestDriverOpts, undefined, configOverrides).determine(),
      );
    }

    for (const [requested, actual] of [
      ['18', '18.2'],
      ['18.4.1', '18.4'],
      ['12', '12.4'],
      ['18.2', '18.2'],
    ]) {
      it(`is ${actual} when a ${actual} simulator is reused for ${requested}`, async function () {
        const result = await discover(
          {platformVersion: requested},
          {getExistingSimulator: async () => simulatorOf(actual)},
        );
        assert.strictEqual(result.platformVersion, actual);
      });
    }

    it('comes from the reused simulator when automatic udid detection falls back to it', async function () {
      const result = await discover(
        {udid: 'auto', platformVersion: '18'},
        {
          detectUdid: async () => {
            throw new Error('No real devices');
          },
          getExistingSimulator: async () => simulatorOf('18.2'),
        },
      );
      assert.strictEqual(result.realDevice, false);
      assert.strictEqual(result.platformVersion, '18.2');
    });

    it('stays as requested when the reused simulator does not report a version', async function () {
      const result = await discover({platformVersion: '18'}, {getExistingSimulator: async () => simulatorOf('')});
      assert.strictEqual(result.platformVersion, '18');
    });

    for (const enforceFreshSimulatorCreation of [true, false]) {
      it(`comes from the created simulator if enforceFreshSimulatorCreation is ${enforceFreshSimulatorCreation}`, async function () {
        const result = await discover(
          {platformVersion: '18', enforceFreshSimulatorCreation},
          {createSimulator: async () => simulatorOf('18.2')},
        );
        assert.strictEqual(result.createdSimulator, true);
        assert.strictEqual(result.platformVersion, '18.2');
      });
    }

    it('stays as requested for a real device', async function () {
      connectedDevices = ['REAL'];
      const result = await discover({udid: 'REAL', platformVersion: '18'}, {});
      assert.strictEqual(result.realDevice, true);
      assert.strictEqual(result.platformVersion, '18');
    });
  });
});
