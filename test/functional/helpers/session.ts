import type {Capabilities} from '@wdio/types';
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

// Only the hook or test calling initSession needs time for two attempts and app preparation.
export const SESSION_TEST_OPTIONS =
  IS_CI && process.env.PREBUILT_WDA_PATH ? {timeout: 2 * E2E_TIMEOUT_MS + 60_000} : {};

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
  return remote({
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
}

/**
 * On CI with preinstalled WDA, split wdaLaunchTimeout across two attempts.
 * Retry once only if the server confirms the first launch failed.
 */
export async function initSession(
  caps: SessionCapabilities,
  remoteOpts: RemoteSessionOptions = {},
): Promise<TestSessionDriver> {
  const opts = 'alwaysMatch' in caps ? caps.alwaysMatch : undefined;
  const launchBudget = IS_CI && opts?.['appium:usePreinstalledWDA'] ? opts['appium:wdaLaunchTimeout'] : undefined;
  if (launchBudget) {
    caps = {...caps, alwaysMatch: {...opts, 'appium:wdaLaunchTimeout': launchBudget / 2}};
  }
  try {
    driver = await createRemoteSession(caps, remoteOpts);
  } catch (err) {
    // Wait for an explicit launch failure. On a transport timeout the first POST may still be running.
    if (
      !launchBudget ||
      !(err instanceof Error) ||
      !err.message.includes('Failed to start the preinstalled WebDriverAgent in ')
    ) {
      throw err;
    }
    process.stderr.write('::warning::Preinstalled WebDriverAgent did not start. Retrying the launch once.\n');
    driver = await createRemoteSession(caps, remoteOpts);
  }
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
