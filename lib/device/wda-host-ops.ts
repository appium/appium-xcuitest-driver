import type {AppiumLogger} from '@appium/types';
import type {Simulator} from 'appium-ios-simulator';
import type {
  RealDevicePreinstalledHostOps,
  SimulatorHostOps,
  WdaHostOps,
  WdaLaunchEnvironment,
} from 'appium-webdriveragent';

import type {XCUITestDriverOpts} from '../desired-caps.js';
import {limitTimeoutMs, supportsApiLevel18, supportsApiLevel27, withTimeout} from '../utils/index.js';
import type {RealDevice} from './real-device-management.js';
import type {RemoteXPCFacade} from './remote-xpc/index.js';

/** The part of the driver that the WDA host operations use. */
export interface WdaHostDriver {
  readonly opts: XCUITestDriverOpts;
  readonly device: unknown;
  readonly log: AppiumLogger;
  readonly remoteXPCFacade: RemoteXPCFacade;
  isRealDevice(): boolean;
}

const XCODE_ONLY_CAPS = [
  'usePrebuiltWDA',
  'useXctestrunFile',
  'prebuildWDA',
  'xcodeOrgId',
  'xcodeSigningId',
  'xcodeConfigFile',
  'keychainPath',
  'keychainPassword',
  'allowProvisioningDeviceRegistration',
  'resultBundlePath',
] as const;

/** `terminate` has no caller-provided limit, and runs when a launch fails */
const SIM_WDA_TERMINATE_TIMEOUT_MS = 10000;

interface HostStrategyCaps {
  udid?: string;
  platformVersion?: string;
  webDriverAgentUrl?: string;
  usePreinstalledWDA?: boolean;
  [key: string]: any;
}

/**
 * Whether the selected session strategy must avoid host-side Xcode/Simulator utilities.
 */
export function isStrictHostUtilityMode(opts: HostStrategyCaps, platform: NodeJS.Platform = process.platform): boolean {
  return platform !== 'darwin' && Boolean(opts.webDriverAgentUrl || opts.usePreinstalledWDA);
}

/**
 * Verifies host-only utility requirements that can be checked before device discovery.
 */
export function assertWdaHostSessionCapsSupported(
  opts: HostStrategyCaps,
  platform: NodeJS.Platform = process.platform,
): void {
  if (platform === 'darwin') {
    return;
  }

  if (!opts.webDriverAgentUrl && !opts.usePreinstalledWDA) {
    throw new Error(
      `The selected XCUITest session strategy requires macOS with Xcode. ` +
        `Use 'appium:usePreinstalledWDA' with a signed prebuilt WebDriverAgent or provide ` +
        `'appium:webDriverAgentUrl' to run from '${platform}'.`,
    );
  }

  if (!opts.udid || opts.udid.toLowerCase() === 'auto') {
    throw new Error(
      `Running XCUITest from '${platform}' without macOS/Xcode requires an explicit real-device ` +
        `'appium:udid'. Simulator discovery and automatic device selection require macOS.`,
    );
  }

  if (opts.usePreinstalledWDA && !opts.webDriverAgentUrl && !opts.platformVersion) {
    throw new Error(
      `Running preinstalled WebDriverAgent from '${platform}' requires 'appium:platformVersion' ` +
        `so RemoteXPC eligibility can be checked without probing host Xcode or Simulator tools.`,
    );
  }

  const xcodeOnlyCaps = XCODE_ONLY_CAPS.filter((capName) => Boolean(opts[capName]));
  if (opts.usePreinstalledWDA && !opts.webDriverAgentUrl && xcodeOnlyCaps.length > 0) {
    throw new Error(
      `The following capabilities require macOS/Xcode and cannot be used with the ` +
        `RemoteXPC preinstalled WebDriverAgent strategy on '${platform}': ` +
        xcodeOnlyCaps.join(', '),
    );
  }
}

/**
 * Creates WebDriverAgent host operations provided by the XCUITest driver.
 */
export function createWdaHostOps(driver: WdaHostDriver): WdaHostOps {
  return {
    simulator: createSimulatorHostOps(driver),
    realDevicePreinstalled: createRealDevicePreinstalledHostOps(driver),
  };
}

/**
 * Verifies the selected WDA lifecycle can run on the current host platform.
 */
export function assertWdaHostPlatformSupported(driver: WdaHostDriver): void {
  if (process.platform === 'darwin') {
    return;
  }

  assertWdaHostSessionCapsSupported(driver.opts);

  if (driver.opts.webDriverAgentUrl) {
    return;
  }

  if (!driver.isRealDevice()) {
    throw new Error(
      `XCUITest simulator sessions require macOS with Xcode. ` +
        `Use a real device with 'appium:usePreinstalledWDA' or provide 'appium:webDriverAgentUrl' ` +
        `to run from '${process.platform}'.`,
    );
  }

  if (!driver.opts.usePreinstalledWDA) {
    throw new Error(
      `The default real-device WebDriverAgent startup strategy requires macOS with Xcode. ` +
        `Use 'appium:usePreinstalledWDA' with a signed prebuilt WebDriverAgent or provide ` +
        `'appium:webDriverAgentUrl' to run from '${process.platform}'.`,
    );
  }

  if (driver.opts.platformVersion && !supportsApiLevel18(driver.opts.platformVersion, driver.opts.platformName)) {
    throw new Error(
      `Running preinstalled WebDriverAgent from '${process.platform}' requires a real device ` +
        `with RemoteXPC tunnel support. The current platformVersion is ` +
        `'${driver.opts.platformVersion}'; use iOS/tvOS 18.0 or newer, or provide ` +
        `'appium:webDriverAgentUrl' for an externally managed WDA.`,
    );
  }
}

function stringifyLaunchEnvironment(env: WdaLaunchEnvironment): Record<string, string> {
  return Object.entries(env).reduce<Record<string, string>>((acc, [key, value]) => {
    acc[key] = String(value);
    return acc;
  }, {});
}

function createSimulatorHostOps(driver: WdaHostDriver): SimulatorHostOps {
  return {
    async launchPreinstalled({bundleId, env, timeoutMs}) {
      // XCTest backgrounds a foreground runner with a Home-button press, which can
      // stall on iPhone Duo. Start in the background, as xcodebuild does.
      const launch = (driver.device as Simulator).launchApp(bundleId, {
        environment: stringifyLaunchEnvironment(env),
        terminateExisting: true,
        activateSuspended: true,
      });
      // CoreSimulator may not respond for minutes, which would keep the device claimed
      const limitMs = limitTimeoutMs(timeoutMs); // setTimeout fires at once above 2^31-1
      await withTimeout(launch, limitMs, `'${bundleId}' did not launch within ${limitMs}ms`);
    },

    async terminate({bundleId}) {
      await withTimeout(
        (driver.device as Simulator).terminateApp(bundleId),
        SIM_WDA_TERMINATE_TIMEOUT_MS,
        `'${bundleId}' did not terminate within ${SIM_WDA_TERMINATE_TIMEOUT_MS}ms`,
      );
    },
  };
}

/**
 * An XCTest runner started in the foreground has to press the Home button to background itself
 * before running UI tests. With the Xcode 27 DDI/XCTest stack that synthesized press is ignored on
 * older iOS versions, so the runner exits with "Failed to background test runner" and never starts
 * its HTTP server (see appium/appium#22636 and #2978). RemoteXPC's process control launches the
 * runner directly in the background, like Xcode does, which skips that step. `devicectl` always
 * brings the runner to the foreground, so it is no longer a reliable launch fallback on
 * iOS/tvOS 27+. It remains a reasonable fallback for older platforms.
 */
function createRealDevicePreinstalledHostOps(driver: WdaHostDriver): RealDevicePreinstalledHostOps {
  return {
    async launchPreinstalled({udid, bundleId, env}) {
      try {
        const dvt = await driver.remoteXPCFacade.requireTunnelService(
          'launch preinstalled WebDriverAgent',
          (Services) => Services.startDVTService(udid),
        );
        try {
          await dvt.processControl.launch({
            bundleId,
            environment: stringifyLaunchEnvironment(env),
            killExisting: true,
            extraOptions: {ActivateSuspended: true},
          });
        } finally {
          await dvt.dvtService.close();
        }
      } catch (err) {
        if (supportsApiLevel27(driver.opts.platformVersion)) {
          throw new Error(`Failed to launch the preinstalled WebDriverAgent via RemoteXPC: ${(err as Error).message}`, {
            cause: err,
          });
        }
        if (process.platform !== 'darwin') {
          throw err;
        }
        driver.log.warn(
          `Failed to launch preinstalled WebDriverAgent via RemoteXPC. ` +
            `Falling back to devicectl. Original error: ${(err as Error).message}`,
        );
        const {devicectl} = driver.device as RealDevice;
        if (!devicectl) {
          throw err;
        }
        await devicectl.launchApp(bundleId, {
          env,
          terminateExisting: true,
        });
      }
    },

    async terminate({udid, bundleId}) {
      try {
        const dvt = await driver.remoteXPCFacade.requireTunnelService(
          'terminate preinstalled WebDriverAgent',
          (Services) => Services.startDVTService(udid),
        );
        try {
          const pid = await dvt.processControl.getPidForBundleIdentifier(bundleId);
          if (!pid) {
            driver.log.info(`The preinstalled WebDriverAgent process '${bundleId}' was not running`);
            return;
          }
          await dvt.processControl.kill(pid);
        } finally {
          await dvt.dvtService.close();
        }
      } catch (err) {
        if (process.platform !== 'darwin') {
          throw err;
        }
        driver.log.warn(
          `Failed to terminate preinstalled WebDriverAgent via RemoteXPC. ` +
            `Falling back to devicectl. Original error: ${(err as Error).message}`,
        );
        const {devicectl} = driver.device as RealDevice;
        if (!devicectl) {
          throw err;
        }
        await devicectl.terminateApp(bundleId);
      }
    },
  };
}
