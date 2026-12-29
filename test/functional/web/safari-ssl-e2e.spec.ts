import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {describe, it, before, after} from 'node:test';

import {fs, tempDir} from 'appium/support.js';
import {waitForCondition} from 'asyncbox';
import {exec} from 'teen_process';
import type {Browser} from 'webdriverio';

import {amendCapabilities, SAFARI_CAPS} from '../desired.js';
import {getFreePort} from '../helpers/ports.js';
import {deleteSession, initSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';
import {doesIncludeCookie, doesNotIncludeCookie, newCookie, oldCookie1} from './helpers/index.js';

let caps: Record<string, any>;
let pemCertificate: string;

describe('Safari SSL', function () {
  let sslServer: https.Server;
  let driver: Browser;
  let localHttpsUrl: string;
  let certDir: string | undefined;

  before(async function () {
    // Create a random self-signed cert/key pair
    certDir = await tempDir.openDir();
    const keyPath = path.join(certDir, 'key.pem');
    const certPath = path.join(certDir, 'cert.pem');
    await exec('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '1',
      '-nodes',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost',
    ]);
    const [privateKey, certificate] = await Promise.all([fs.readFile(keyPath, 'utf8'), fs.readFile(certPath, 'utf8')]);
    pemCertificate = certificate;
    const port = await getFreePort();
    localHttpsUrl = `https://localhost:${port}/`;
    // Host an SSL server that uses that certificate
    const serverOpts = {key: privateKey, cert: pemCertificate};
    sslServer = https
      .createServer(serverOpts, (req, res) => {
        res.end('Arbitrary text');
      })
      .listen(port);

    caps = amendCapabilities(SAFARI_CAPS, {
      'appium:safariInitialUrl': localHttpsUrl,
      'appium:noReset': true,
      'appium:customSSLCert': pemCertificate + os.EOL,
    });
  });
  after(async function () {
    await deleteSession();
    if (sslServer) {
      await sslServer.close();
    }
    if (certDir) {
      await fs.rimraf(certDir);
    }
  });

  // One session: the cert is installed once and reused for the secure cookie checks below.
  describe('with the cert provided in desired capabilities', function () {
    const secureCookie = {
      ...newCookie,
      secure: true,
      name: 'securecookie',
      value: 'this is a secure cookie',
    };

    before(async function () {
      driver = await initSession(caps);
    }, SESSION_TEST_OPTIONS);

    it('should open pages with untrusted certs if the cert was provided in desired capabilities', async function () {
      // one page source can take >10 s on a slow runner (page initialization)
      await waitForCondition(async () => (await driver.getPageSource()).includes('Arbitrary text'), {
        waitMs: 30000,
        intervalMs: 1000,
      });
    });

    it('should set, keep and delete secure cookies without touching other cookies', async function () {
      await driver.url(localHttpsUrl);
      await driver.setCookies([oldCookie1]);
      await driver.deleteCookie(secureCookie.name);
      doesNotIncludeCookie(await driver.getCookies(), secureCookie);

      await driver.setCookies([secureCookie]);
      let cookies = await driver.getCookies();
      doesIncludeCookie(cookies, secureCookie);
      doesIncludeCookie(cookies, oldCookie1);

      await driver.deleteCookie(secureCookie.name);
      cookies = await driver.getCookies();
      doesNotIncludeCookie(cookies, secureCookie);
      doesIncludeCookie(cookies, oldCookie1);
    });
  });
});
