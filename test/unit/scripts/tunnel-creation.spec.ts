import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {afterEach, beforeEach, describe, it, mock} from 'node:test';
import {pathToFileURL} from 'node:url';

import * as remotexpc from 'appium-ios-remotexpc';
import {logger} from 'appium/support.js';
import {waitForCondition} from 'asyncbox';
import sinon from 'sinon';

const scriptUrl = pathToFileURL(path.resolve('scripts/tunnel-creation.mjs')).href;

const closedTunnels: string[] = [];
let registryServer: remotexpc.TunnelRegistryServer;
const discoverServices = sinon.stub();
const stopWatch = sinon.stub();
const watchTunnel = sinon.stub().returns({stop: stopWatch});

mock.module(new URL('./lib/root.mjs', scriptUrl).href, {namedExports: {assertRoot: async () => {}}});
mock.module('@appium/strongbox', {
  namedExports: {
    strongbox: () => ({}),
    BaseItem: class {
      async read() {}
      async write() {}
    },
  },
});
mock.module('appium-ios-remotexpc', {
  namedExports: {
    ...remotexpc,
    createUsbmux: async () => ({
      listDevices: async () =>
        ['bad', 'good'].map((udid, index) => ({
          DeviceID: index,
          Properties: {SerialNumber: udid, ConnectionType: 'USB', ProductID: 1},
        })),
      close: async () => {},
    }),
    createLockdownServiceByUDID: async (udid: string) => ({
      lockdownService: {},
      device: {DeviceID: 0, Properties: {SerialNumber: udid}},
    }),
    startCoreDeviceProxyTcp: async (_service: unknown, _deviceId: number, udid: string) => ({socket: udid}),
    TunnelManager: {
      getTunnel: async (udid: string) => ({
        Address: `address-of-${udid}`,
        RsdPort: 1,
        closer: async () => {
          closedTunnels.push(udid);
        },
      }),
      getTunnelPsk: async (deviceId: string) => ({
        Address: `address-of-${deviceId}`,
        RsdPort: 1,
        closer: async () => {
          closedTunnels.push(deviceId);
        },
      }),
      closeAllTunnels: async () => {},
    },
    // Each given identifier belongs to the same Apple TV
    AppleTVTunnelService: class {
      async startTunnel(_host: unknown, deviceId: string) {
        return {tcpSocket: deviceId, psk: Buffer.alloc(0), device: {identifier: 'tv'}};
      }
      disconnect() {}
    },
    watchTunnelRegistryOnDead: watchTunnel,
    discoverServices,
    // The real registry without its HTTP listener
    startTunnelRegistryServer: async (...args: ConstructorParameters<typeof remotexpc.TunnelRegistryServer>) => {
      registryServer = new remotexpc.TunnelRegistryServer(...args);
      return registryServer;
    },
  },
});

describe('scripts/tunnel-creation', () => {
  const originalArgv = process.argv;
  const originalExitCode = process.exitCode;
  let exit: sinon.SinonStub;

  beforeEach(() => {
    closedTunnels.length = 0;
    exit = sinon.stub(process, 'exit');
    stopWatch.resetHistory();
    watchTunnel.resetHistory();
    discoverServices.reset();
    discoverServices.resolves([]);
  });

  afterEach(() => {
    sinon.restore();
    process.argv = originalArgv;
    process.exitCode = originalExitCode;
  });

  // The script runs on import, so each run needs its own module instance
  async function runScript(...args: string[]) {
    process.argv = ['node', 'tunnel-creation', '--udid', 'bad', '--udid', 'good', ...args];
    await import(`${scriptUrl}?run=${randomUUID()}`);
  }

  const getPublishedUdids = () => Object.keys(registryServer.getRegistry().tunnels).sort();

  it('keeps the tunnels of other devices if the service discovery of one device fails', async () => {
    discoverServices.withArgs('bad').rejects(new Error('ECONNREFUSED'));

    const info = sinon.spy(logger.getLogger().unwrap(), 'info');

    await runScript();

    sinon.assert.notCalled(exit);
    assert.deepEqual(getPublishedUdids(), ['good']);
    assert.deepEqual(closedTunnels, ['bad']);
    sinon.assert.calledWith(info, 'TunnelCreation', 'USB tunnels: 1');
    sinon.assert.calledWith(info, 'TunnelCreation', 'Published tunnels: 1');
  });

  it('recreates the tunnel of the failed device if retries are enabled', async () => {
    discoverServices.withArgs('bad').onFirstCall().rejects(new Error('ECONNREFUSED'));

    await runScript('--disconnect-retry-max-attempts', '1', '--disconnect-retry-interval-ms', '1');
    await waitForCondition(() => getPublishedUdids().includes('bad'), {waitMs: 5000, intervalMs: 5});

    sinon.assert.notCalled(exit);
    assert.deepEqual(getPublishedUdids(), ['bad', 'good']);
    assert.deepEqual(closedTunnels, ['bad']);
  });

  it('closes each recreated tunnel which could not be published', async () => {
    discoverServices.withArgs('bad').rejects(new Error('ECONNREFUSED'));

    await runScript('--disconnect-retry-max-attempts', '2', '--disconnect-retry-interval-ms', '1');
    await waitForCondition(() => closedTunnels.length === 3, {waitMs: 5000, intervalMs: 5});

    sinon.assert.notCalled(exit);
    assert.deepEqual(getPublishedUdids(), ['good']);
    assert.deepEqual(closedTunnels, ['bad', 'bad', 'bad']);
  });

  it('keeps the current tunnel of an Apple TV which was found under two identifiers', async () => {
    discoverServices.withArgs('tv', 'address-of-discovered').rejects(new Error('ECONNREFUSED'));

    await runScript('--appletv-device-id', 'discovered', '--appletv-device-id', 'paired');

    sinon.assert.notCalled(exit);
    assert.deepEqual(getPublishedUdids(), ['bad', 'good', 'tv']);
    assert.deepEqual(closedTunnels, ['discovered']);
  });

  it('keeps a tunnel which was recreated while the service discovery of the old one was running', async () => {
    discoverServices
      .withArgs('bad')
      .onFirstCall()
      .callsFake(async () => {
        await watchTunnel.firstCall.args[0].onTunnelDead({udid: 'bad', address: 'address-of-bad'});
        await waitForCondition(() => getPublishedUdids().includes('bad'), {waitMs: 5000, intervalMs: 5});
        throw new Error('ECONNREFUSED');
      });

    await runScript('--disconnect-retry-max-attempts', '1', '--disconnect-retry-interval-ms', '1');

    sinon.assert.notCalled(exit);
    assert.deepEqual(getPublishedUdids(), ['bad', 'good']);
    assert.deepEqual(closedTunnels, ['bad']);
  });

  it('exits with an error if no tunnel could be published', async () => {
    discoverServices.rejects(new Error('ECONNREFUSED'));

    await runScript('--disconnect-retry-max-attempts', '0');

    sinon.assert.calledOnceWithExactly(exit, 1);
    assert.deepEqual(closedTunnels.toSorted(), ['bad', 'good']);
    // Once for each tunnel: the cleanup must not keep the watchers which were stopped before
    sinon.assert.calledTwice(stopWatch);
  });
});
