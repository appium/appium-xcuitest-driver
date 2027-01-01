import {
  createSimulator,
  listSimulators,
  getSimulator,
  type SimulatorListEntry,
  type Simulator,
  type LocalizationOptions,
} from 'appium-ios-simulator';
import {resetTestProcesses} from 'appium-webdriveragent';
import {util, timing} from 'appium/support.js';

import type {XCUITestDriverOpts} from '../capabilities/types.js';
import {UDID_AUTO} from '../constants.js';
import {isEmpty, normalizePlatformName} from '../utils/index.js';
import type {DeviceDriver} from './device-driver.js';
import {buildSafariPreferences} from './safari-preferences.js';

const APPIUM_SIM_PREFIX = 'appiumTest';
// The name that `createSim` gives to a temporary simulator
const TEMPORARY_SIM_NAME_PATTERN = new RegExp(`^${APPIUM_SIM_PREFIX}-[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}-`, 'i');
// `18`, `18.4` or `18.4.1`
const NUMERIC_VERSION_PATTERN = /^(\d+)(?:\.(\d+))?(?:\.\d+)?$/;
// `27.2`, or `27.2-iPhone19-4` if the runtime is made for one device model
const SDK_VERSION_PATTERN = /^(\d+\.\d+)(?:[-.]|$)/;

export interface SimulatorLookupOptions {
  /** The name of the device to lookup */
  deviceName?: string;
  /** The platform version string */
  platformVersion: string;
  /** The full path to the simulator devices set */
  simulatorDevicesSetPath?: string;
  /** Simulator udid */
  udid?: string;
  /** The name of the current platform */
  platformName?: string;
}

export interface SimulatorInstallOptions {
  /** Whether to skip app uninstall before installing it */
  skipUninstall?: boolean;
  /** Whether the simulator is brand new */
  newSimulator?: boolean;
}

/**
 * Create a new simulator with `appiumTest-` prefix and return the object.
 *
 * @returns Simulator object associated with the udid passed in.
 */
export async function createSim(this: DeviceDriver, opts: XCUITestDriverOpts = this.opts): Promise<Simulator> {
  const {simulatorDevicesSetPath: devicesSetPath, deviceName, platformVersion} = opts;
  const platform = normalizePlatformName(opts.platformName);
  if (!deviceName) {
    let deviceNames: string[] = [];
    try {
      // A temporary simulator is deleted when the session that created it ends
      const devices = (await listSimulators({devicesSetPath})).filter(
        (d) => d.platform === platform && !TEMPORARY_SIM_NAME_PATTERN.test(d.name),
      );
      deviceNames = (platformVersion ? filterByPlatformVersion(devices, platformVersion) : devices).map((d) => d.name);
    } catch {}
    throw new Error(
      `'deviceName' must be provided in order to create a new Simulator for ${platform} platform. ` +
        `Currently available device names: ${deviceNames.join(', ')}`,
    );
  }

  if (!platformVersion) {
    throw new Error(`'platformVersion' is required.`);
  }

  const simName = `${APPIUM_SIM_PREFIX}-${util.uuidV4().toUpperCase()}-${deviceName}`;
  this.log.debug(`Creating a temporary Simulator device '${simName}'`);
  // `createSimulator` finds no runtime for `18.4.1` if the installed one is `18.4`. Any other version stays as it is.
  const runtimeVersion = platformVersion.replace(/^(\d+\.\d+)\.\d+$/, '$1');
  const udid = await createSimulator(simName, deviceName, runtimeVersion, {platform, devicesSetPath});
  return await getSimulator(udid, {
    platform,
    checkExistence: false,
    devicesSetPath,
    // appium-ios-simulator still resolves AppiumLogger from a pre-Appium4 @appium/types copy;
    // structurally compatible at runtime, just not nominally typed yet.
    logger: this.log as any,
  });
}

/**
 * Case-insensitively resolves a simulator udid to the exact case `simctl` reports it in.
 * Different callers (a user-supplied capability vs. simctl's own CoreSimulator-reported
 * list) do not necessarily agree on letter case.
 *
 * @param platform - Only match devices of this platform; any platform if omitted
 * @returns The matching device's canonical udid, or `undefined` if no device matches.
 */
export async function findSimulatorUdidCase(
  udid: string,
  devicesSetPath: string | undefined,
  platform?: string,
): Promise<string | undefined> {
  return (await findSimulatorByUdid(udid, devicesSetPath, platform))?.udid;
}

/**
 * Same as {@linkcode findSimulatorUdidCase}, but returns the whole list entry
 * (e.g. to check the simulator platform).
 */
export async function findSimulatorByUdid(
  udid: string,
  devicesSetPath: string | undefined,
  platform?: string,
): Promise<SimulatorListEntry | undefined> {
  const devices = await listSimulators({devicesSetPath});
  return devices.find((d) => (!platform || d.platform === platform) && d.udid.toLowerCase() === udid.toLowerCase());
}

/**
 * Get an existing simulator matching the provided capabilities.
 *
 * @returns The matched Simulator instance or `null` if no matching device is found.
 */
export async function getExistingSim(
  this: DeviceDriver,
  opts: XCUITestDriverOpts = this.opts,
): Promise<Simulator | null> {
  const {platformVersion, deviceName, udid, simulatorDevicesSetPath: devicesSetPath, platformName} = opts;

  const platform = normalizePlatformName(platformName);
  const selectSim = async (dev: Pick<SimulatorListEntry, 'udid'>): Promise<Simulator> =>
    await getSimulator(dev.udid, {
      platform,
      checkExistence: false,
      devicesSetPath,
      logger: this.log as any,
    });

  if (udid && String(udid).toLowerCase() !== UDID_AUTO) {
    this.log.debug(`Looking for an existing Simulator with UDID '${udid}'`);
    const canonicalUdid = await findSimulatorUdidCase(String(udid), devicesSetPath, platform);
    return canonicalUdid ? await selectSim({udid: canonicalUdid}) : null;
  }

  if (!platformVersion) {
    this.log.debug(`Provide 'platformVersion' capability if you prefer an existing Simulator to be selected`);
    return null;
  }

  const devices = filterByPlatformVersion(
    (await listSimulators({devicesSetPath})).filter((d) => d.platform === platform),
    platformVersion,
  );
  this.log.debug(
    `Looking for an existing Simulator with platformName: ${platform}, ` +
      `platformVersion: ${platformVersion}, deviceName: ${deviceName}`,
  );
  for (const device of devices) {
    // A temporary simulator belongs to the session that created it, which deletes it at the end
    if (deviceName ? device.name === deviceName : !TEMPORARY_SIM_NAME_PATTERN.test(device.name)) {
      if (!deviceName) {
        this.log.debug(
          `The 'deviceName' capability value is empty. ` +
            `Selecting the first matching device '${device.name}' having the ` +
            `'platformVersion' set to ${platformVersion}`,
        );
      }
      return await selectSim(device);
    }
  }
  return null;
}

/**
 * Shutdown simulator
 */
export async function shutdownSimulator(this: DeviceDriver): Promise<void> {
  const device = this.device as Simulator;
  // stop XCTest processes if running to avoid unexpected side effects
  await resetTestProcesses(device.udid, true);
  await device.shutdown();
}

/**
 * Run simulator reset
 * @param enforceSimulatorShutdown Whether to enforce simulator shutdown
 */
export async function runSimulatorReset(this: DeviceDriver, enforceSimulatorShutdown: boolean = false): Promise<void> {
  const {noReset, fullReset, keychainsExcludePatterns, keepKeyChains, bundleId, app, browserName} = this.opts;
  if (noReset && !fullReset) {
    // noReset === true && fullReset === false
    this.log.debug('Reset: noReset is on. Leaving simulator as is');
    return;
  }
  const device = this.device as Simulator;

  if (!this.device) {
    this.log.debug('Reset: no device available. Skipping');
    return;
  }

  if (fullReset) {
    this.log.debug('Reset: fullReset is on. Cleaning simulator');
    await shutdownSimulator.bind(this)();
    const isKeychainsBackupSuccessful = (keychainsExcludePatterns || keepKeyChains) && (await device.backupKeychains());
    await device.clean();
    if (isKeychainsBackupSuccessful) {
      await device.restoreKeychains(keychainsExcludePatterns?.split(',')?.map((x) => x.trim()) || []);
      this.log.info(`Successfully restored keychains after full reset`);
    } else if (keychainsExcludePatterns || keepKeyChains) {
      this.log.warn('Cannot restore keychains after full reset, because ' + 'the backup operation did not succeed');
    }
  } else if (bundleId) {
    // fastReset or noReset

    // Terminate the app under test if it is still running on Simulator
    try {
      await device.terminateApp(bundleId);
    } catch {
      this.log.warn(`Reset: failed to terminate Simulator application with id "${bundleId}"`);
    }

    if (app) {
      this.log.info('Not scrubbing third party app in anticipation of uninstall');
    } else {
      const isSafari = String(browserName).toLowerCase() === 'safari';
      try {
        if (isSafari) {
          await device.scrubSafari(true);
        } else {
          await device.scrubApp(bundleId);
        }
      } catch (err) {
        this.log.debug((err as Error).stack);
        this.log.warn((err as Error).message);
        this.log.warn(
          `Reset: could not scrub ${
            isSafari ? 'Safari browser' : 'application with id "' + this.opts.bundleId + '"'
          }. ` + `Leaving as is.`,
        );
      }
    }

    if (enforceSimulatorShutdown && (await device.isRunning())) {
      await shutdownSimulator.bind(this)();
    }
  }
}

/**
 * Install app to simulator
 * @param app The app to the path
 * @param bundleId The bundle id to ensure it is already installed and uninstall it
 * @param opts Install options
 */
export async function installToSimulator(
  this: DeviceDriver,
  app: string,
  bundleId?: string,
  opts: SimulatorInstallOptions = {},
): Promise<void> {
  if (!app) {
    this.log.debug('No app path is given. Nothing to install.');
    return;
  }

  const {skipUninstall, newSimulator = false} = opts;
  const device = this.device as Simulator;

  if (!skipUninstall && !newSimulator && bundleId && (await device.isAppInstalled(bundleId))) {
    this.log.debug(`Reset requested. Removing app with id '${bundleId}' from the device`);
    await device.removeApp(bundleId);
  }

  this.log.debug(`Installing '${app}' on Simulator with UUID '${device.udid}'...`);
  const timer = new timing.Timer().start();
  await device.installApp(app);
  this.log.info(`The app has been successfully installed in ${timer.getDuration().asMilliSeconds.toFixed(0)}ms`);
}

/**
 * Shutdown other simulators
 */
export async function shutdownOtherSimulators(this: DeviceDriver): Promise<void> {
  const device = this.device as Simulator;
  const devicesSetPath = device.devicesSetPath ?? undefined;
  const allDevices = await listSimulators({devicesSetPath});
  const otherBootedDevices = allDevices.filter(({udid, state}) => udid !== device.udid && state === 'Booted');
  if (isEmpty(otherBootedDevices)) {
    this.log.info('No other running simulators have been detected');
    return;
  }
  this.log.info(
    `Detected ${util.pluralize('other running Simulator', otherBootedDevices.length, true)}. Shutting them down...`,
  );
  for (const {udid, platform} of otherBootedDevices) {
    // It is necessary to stop the corresponding xcodebuild process before killing
    // the simulator, otherwise it will be automatically restarted
    await resetTestProcesses(udid, true);
    const otherSim = await getSimulator(udid, {
      platform,
      checkExistence: false,
      devicesSetPath,
      logger: this.log as any,
    });
    await otherSim.shutdown();
  }
}

/**
 * Configures Safari options based on the given session capabilities
 *
 * @returns true if any preferences have been updated
 */
export async function setSafariPrefs(this: DeviceDriver): Promise<boolean> {
  const prefs = buildSafariPreferences(this.opts);
  if (isEmpty(prefs)) {
    return false;
  }

  this.log.debug(`About to update Safari preferences: ${JSON.stringify(prefs)}`);
  await (this.device as Simulator).updateSafariSettings(prefs);
  return true;
}

/**
 * Changes Simulator localization preferences
 *
 * @returns True if preferences were changed
 */
export async function setLocalizationPrefs(this: DeviceDriver): Promise<boolean> {
  const {language, locale, calendarFormat, skipSyncUiDialogTranslation} = this.opts;
  const l10nConfig: LocalizationOptions = {};
  if (language) {
    l10nConfig.language = {name: language, skipSyncUiDialogTranslation};
  }
  if (locale) {
    l10nConfig.locale = {name: locale};
    if (calendarFormat) {
      l10nConfig.locale.calendar = calendarFormat;
    }
  }
  if (isEmpty(l10nConfig)) {
    return false;
  }

  this.log.debug(`About to update localization preferences: ${JSON.stringify(l10nConfig)}`);
  await (this.device as Simulator).configureLocalization(l10nConfig);
  return true;
}

/**
 * Selects the simulators that run the given platform version.
 * Simulators are listed with a `major.minor` version, while the capability may also be given
 * as `major` or `major.minor.patch`. Exact matches go first, then the normalized version
 * (`18` -> `18.0`, `18.4.1` -> `18.4`), then any minor version when only the major number
 * is given. These last ones go from the lowest version to the highest. The driver normalizes `18`
 * to `18.0`, so the lowest one is the closest. Installing a newer runtime does not change the pick.
 * A runtime made for one device model, like `27.2-iPhone19-4`, counts as `27.2`.
 * Any other value, like `18-beta`, only matches exactly, because `fullReset` erases the match.
 */
function filterByPlatformVersion(devices: SimulatorListEntry[], platformVersion: string): SimulatorListEntry[] {
  const exactMatches = devices.filter((d) => d.sdk === platformVersion);
  const [, major, minor] = NUMERIC_VERSION_PATTERN.exec(platformVersion) ?? [];
  if (!major) {
    return exactMatches;
  }
  const toMajorMinor = (d: SimulatorListEntry) => SDK_VERSION_PATTERN.exec(d.sdk)?.[1];
  // numeric, so that 18.10 goes after 18.2
  const compareSdks = (a: SimulatorListEntry, b: SimulatorListEntry) =>
    a.sdk.localeCompare(b.sdk, 'en', {numeric: true});
  return [
    ...new Set([
      ...exactMatches,
      ...devices.filter((d) => toMajorMinor(d) === `${major}.${minor ?? 0}`).sort(compareSdks),
      ...(minor ? [] : devices.filter((d) => toMajorMinor(d)?.startsWith(`${major}.`)).sort(compareSdks)),
    ]),
  ];
}
