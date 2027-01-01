import type {Capabilities} from '@wdio/types';
import {exec} from 'teen_process';
import type {Browser} from 'webdriverio';

import {IS_CI} from './ci.js';

export const HOST = process.env.APPIUM_TEST_SERVER_HOST || '127.0.0.1';
export const PORT = parseInt(String(process.env.APPIUM_TEST_SERVER_PORT), 10) || 4567;
// A modest margin above the server-side wdaLaunchTimeout/wdaConnectionTimeout/
// simulatorStartupTimeout caps (4 min, set in desired.ts) used by these tests: if the
// client-side timeout races those and fires first, the server-side session creation
// still completes moments later, leaving an orphaned session that locks the device
// and cascades into failures for every subsequent test. Genuine WDA-launch hangs are
// not worth waiting out further than this - those should fail (or be skipped) rather
// than balloon the whole suite's runtime.
const E2E_TIMEOUT_MS = 60 * 1000 * 5;
// Must fire before the runner's 5 min test timeout, after which the process may exit at any moment
const HUNG_SESSION_MS = E2E_TIMEOUT_MS - 60 * 1000;

export type SessionCapabilities = Capabilities.RequestedStandaloneCapabilities;

type RemoteSessionOptions = Omit<
  Capabilities.WebdriverIOConfig,
  'hostname' | 'port' | 'capabilities' | 'connectionRetryTimeout' | 'connectionRetryCount'
>;

type TestSessionDriver = Browser & {
  name?: string;
  errored?: boolean;
};

let driver: TestSessionDriver | undefined;

export async function createRemoteSession(
  caps: SessionCapabilities,
  remoteOpts: RemoteSessionOptions = {},
): Promise<Browser> {
  const {remote} = await import('webdriverio');
  const watchdog = IS_CI ? setTimeout(releaseHungSimulatorLaunch, HUNG_SESSION_MS) : undefined;
  try {
    return await remote({
      hostname: HOST,
      port: PORT,
      capabilities: caps,
      connectionRetryTimeout: E2E_TIMEOUT_MS,
      // A retry would POST /session again while the first attempt is still starting WDA on the
      // same device, leaving an orphaned session that fails every following test
      connectionRetryCount: 0,
      // wdio 10 defaults to strict selectors; the tests rely on first-match $()
      strictSelectors: false,
      ...remoteOpts,
    });
  } finally {
    clearTimeout(watchdog);
  }
}

export async function initSession(
  caps: SessionCapabilities,
  remoteOpts: RemoteSessionOptions = {},
): Promise<TestSessionDriver> {
  driver = await createRemoteSession(caps, remoteOpts);
  driver.name = undefined;
  driver.errored = false;
  return driver;
}

export async function deleteRemoteSession(sessionDriver?: Browser): Promise<void> {
  if (!sessionDriver) {
    return;
  }
  try {
    await sessionDriver.deleteSession();
  } catch {}
}

export async function deleteSession(): Promise<void> {
  try {
    await deleteRemoteSession(driver);
  } finally {
    driver = undefined;
  }
}

// A hung CoreSimulator launch cannot be canceled and keeps the device claimed by the server.
// Restarting CoreSimulatorBridge released it in simulated stalls, so later tests can start sessions.
async function releaseHungSimulatorLaunch(): Promise<void> {
  // eslint-disable-next-line no-console
  console.warn('::warning::Session creation looks hung, restarting CoreSimulatorBridge');
  // pkill exits with 1 if there is nothing to kill
  await exec('pkill', ['-9', '-f', '/CoreSimulatorBridge$']).catch(() => {});
}
