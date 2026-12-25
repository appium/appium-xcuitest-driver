import assert from 'node:assert/strict';
import {channel} from 'node:diagnostics_channel';
import {once} from 'node:events';
import {createServer} from 'node:http';
import type {Socket} from 'node:net';
import {describe, it, type TestContext} from 'node:test';

import {WebDriverAgent} from 'appium-webdriveragent';
import {WebDriverProxy, errors} from 'appium/driver.js';
import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';
import {TimeoutError} from '../../../lib/utils/index.js';

async function startServer(t: TestContext, failMethod?: 'GET' | 'POST' | 'DELETE') {
  const requests: string[] = [];
  const sockets = new Map<number, Socket>();
  const clients = new Map<number, Socket>();
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    res.setHeader('Content-Type', 'application/json');
    if (req.method === failMethod) {
      res.writeHead(500).end(JSON.stringify({value: {error: 'unknown error', message: 'rejected by WDA'}}));
    } else if (req.url === '/status') {
      res.end(JSON.stringify({value: {ready: true, build: {}}}));
    } else if (req.method === 'POST' && req.url === '/session') {
      res.end(JSON.stringify({value: {sessionId: 'test', capabilities: {}}}));
    } else if (req.method === 'DELETE' && req.url === '/session/test') {
      res.end(JSON.stringify({value: null}));
    } else {
      res.writeHead(404).end();
    }
  });
  server.keepAliveTimeout = 0;
  server.on('connection', (socket) => {
    const port = socket.remotePort!;
    sockets.set(port, socket);
    socket.once('close', () => {
      sockets.delete(port);
      clients.delete(port);
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const {port} = address;
  const channelForClients = channel('net.client.socket');
  function trackClient(message: unknown) {
    const {socket} = message as {socket: Socket};
    socket.once('connect', () => {
      if (socket.remotePort === port) {
        clients.set(socket.localPort!, socket);
      }
    });
  }
  channelForClients.subscribe(trackClient);
  t.after(async () => {
    channelForClients.unsubscribe(trackClient);
    server.closeAllConnections();
    await server[Symbol.asyncDispose]();
  });

  return {
    requests,
    createDriver(mode: 'cached' | 'external') {
      const driver = new XCUITestDriver({} as any);
      const opts = {
        udid: 'test',
        wdaBaseUrl: 'http://127.0.0.1',
        wdaLocalPort: port,
        useNewWDA: false,
        webDriverAgentUrl: mode === 'external' ? `http://127.0.0.1:${port}` : undefined,
        wdaStartupRetries: 1,
      };
      driver.sessionId = 'test';
      Object.assign(driver.opts, opts);
      driver._wda = new WebDriverAgent({device: {udid: 'test'}, ...opts});
      sinon.stub(driver.deviceConnectionsFactory, 'requestConnection').resolves();
      sinon.stub(driver.wda, 'cleanupObsoleteProcesses').resolves();
      sinon.stub(driver.wda, 'isSourceFresh').resolves(true);
      return driver;
    },
    async openSockets() {
      // Wait only for close events already initiated by the client.
      for (const [clientPort, socket] of sockets) {
        if (clients.get(clientPort)?.destroyed) {
          await once(socket, 'close');
        }
      }
      return sockets.size;
    },
  };
}

describe('WDA teardown', function () {
  it('releases both proxies after DELETE while keeping the cached WDA running', async function (t) {
    const server = await startServer(t);
    const counts = [];
    for (let i = 0; i < 10; ++i) {
      const driver = server.createDriver('cached');
      const quit = sinon.spy(driver.wda, 'quit');
      await driver.startWda();
      assert.ok(driver.wda.webDriverAgentUrl);
      assert.equal(driver.wda.canSkipXcodebuild, false);
      assert.ok(driver.wda.noSessionProxy);
      await driver.wda.noSessionProxy.command('/status', 'GET');
      await driver.stopWda();
      sinon.assert.notCalled(quit);
      counts.push(await server.openSockets());
    }
    t.diagnostic(`Cached WDA sockets after stop: ${counts.join(', ')}`);
    assert.equal(server.requests.filter((r) => r === 'DELETE /session/test').length, 10);
    assert.deepEqual(counts, Array(10).fill(0));
  });

  for (const [mode, method] of [
    ['cached', 'POST'],
    ['external', 'POST'],
    ['external', 'GET'],
  ] as const) {
    const request = method === 'GET' ? 'GET /status' : 'POST /session';
    it(`releases ${mode} proxies after ${request} fails during startup`, async function (t) {
      const server = await startServer(t, method);
      const counts = [];
      for (let i = 0; i < 10; ++i) {
        const driver = server.createDriver(mode);
        const quit = sinon.spy(driver.wda, 'quit');
        await assert.rejects(driver.startWda(), /rejected by WDA/);
        assert.equal(driver.wda.fullyStarted, false);
        await driver.stopWda();
        sinon.assert.notCalled(quit);
        counts.push(await server.openSockets());
      }
      t.diagnostic(`${mode} sockets after failed ${request}: ${counts.join(', ')}`);
      assert.ok(server.requests.includes(request));
      assert.equal(server.requests.filter((r) => r === 'POST /session').length, method === 'POST' ? 10 : 0);
      assert.equal(
        server.requests.some((r) => r.startsWith('DELETE ')),
        false,
      );
      assert.deepEqual(counts, Array(10).fill(0));
    });
  }

  it('releases the cached proxies even if DELETE fails', async function (t) {
    const server = await startServer(t, 'DELETE');
    const driver = server.createDriver('cached');
    await driver.startWda();
    const quit = sinon.spy(driver.wda, 'quit');
    await driver.stopWda();
    assert.equal(server.requests.at(-1), 'DELETE /session/test');
    sinon.assert.notCalled(quit);
    assert.equal(await server.openSockets(), 0);
  });

  it('still quits an explicitly configured external WDA client after DELETE', async function (t) {
    const server = await startServer(t);
    const driver = server.createDriver('external');
    await driver.startWda();
    const quit = sinon.spy(driver.wda, 'quit');
    await driver.stopWda();
    assert.equal(server.requests.at(-1), 'DELETE /session/test');
    sinon.assert.calledOnce(quit);
    assert.equal(await server.openSockets(), 0);
  });

  it('preserves shutdown of a managed WDA when useNewWDA is set', async function () {
    const driver = new XCUITestDriver({} as any);
    driver.opts.useNewWDA = true;
    driver._wda = new WebDriverAgent({device: {udid: 'test'}});
    driver.wda.fullyStarted = true;
    const shutdown = sinon.stub(driver.wda.xcodebuild, 'quit').resolves();
    await driver.stopWda();
    sinon.assert.calledOnce(shutdown);
  });

  for (const mode of ['cached', 'external', 'managed', 'preinstalled'] as const) {
    it(`runs ${mode} WDA teardown once when DELETE times out`, async function () {
      const driver = new XCUITestDriver({} as any);
      driver.sessionId = 'test';
      driver.opts.udid = 'test';
      driver.opts.commandTimeouts = {deleteSession: 1000};
      driver.opts.useNewWDA = mode === 'managed';
      const url = 'http://127.0.0.1:8100';
      const wda = new WebDriverAgent({
        device: {udid: 'test'},
        webDriverAgentUrl: mode === 'external' ? url : undefined,
        usePreinstalledWDA: mode === 'preinstalled',
      });
      if (mode === 'cached') {
        wda.webDriverAgentUrl = url;
      }
      driver._wda = wda;
      wda.fullyStarted = true;
      wda.jwproxy = new WebDriverProxy();
      const command = sinon.stub(wda.jwproxy, 'command').rejects(new TimeoutError());
      const quit = sinon.stub(wda, 'quit').resolves();
      const release = sinon.spy(wda, 'releaseProxies');
      const disconnect = sinon.stub(driver.deviceConnectionsFactory, 'releaseConnection').resolves();
      const shutdown = sinon.spy(driver, 'startUnexpectedShutdown');
      const teardown = sinon.spy(driver, 'deleteSession');

      await assert.rejects(driver.executeCommand('deleteSession', 'test'), errors.TimeoutError);
      // Shutdown emits its event before it awaits the nested deleteSession call.
      await Promise.all(shutdown.returnValues);
      const [, nested] = await Promise.allSettled(teardown.returnValues);
      assert.equal(nested?.status, 'fulfilled');

      sinon.assert.calledOnce(command);
      sinon.assert.calledWith(command, '/session/test', 'DELETE');
      sinon.assert.calledOnce(shutdown);
      sinon.assert.calledOnceWithExactly(disconnect, 'test');
      assert.equal(quit.callCount, mode === 'cached' ? 0 : 1);
      assert.equal(release.callCount, mode === 'cached' ? 1 : 0);
    });
  }

  it('allows teardown before WDA has been initialized', async function () {
    const driver = new XCUITestDriver({} as any);
    await driver.stopWda();
  });
});
