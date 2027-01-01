import type {AppiumLogger} from '@appium/types';
import {getSimulator, type Simulator} from 'appium-ios-simulator';

import type {XCUITestDriverOpts} from '../capabilities/types.js';
import {UDID_AUTO} from '../constants.js';
import {getAndCheckIosSdkVersion, normalizePlatformName, normalizePlatformVersion} from '../utils/index.js';
import {getConnectedDevices, RealDevice} from './real-device-management.js';
import {findSimulatorByUdid} from './simulator-management.js';
import {isStrictHostUtilityMode} from './wda-host-ops.js';

export interface DeviceDiscoveryResult {
  device: Simulator | RealDevice;
  realDevice: boolean;
  udid: string;
  createdSimulator: boolean;
  iosSdkVersion: string | null;
  platformVersion?: string;
}

export interface DeviceDiscoveryOptions {
  driverOpts: XCUITestDriverOpts;
  log: AppiumLogger;
  detectUdid: () => Promise<string>;
  getExistingSimulator: (opts: XCUITestDriverOpts) => Promise<Simulator | null | undefined>;
  createSimulator: (opts: XCUITestDriverOpts) => Promise<Simulator>;
}

interface DeviceDiscoveryStrategy {
  isApplicable: (sessionOpts: XCUITestDriverOpts) => boolean;
  determine: () => Promise<DeviceDiscoveryResult>;
}

export class DeviceDiscovery {
  private createdSimulator = false;
  private iosSdkVersion: string | null = null;
  private platformVersion: string | undefined;

  constructor(private readonly config: DeviceDiscoveryOptions) {}

  private get log(): AppiumLogger {
    return this.config.log;
  }

  private get sessionOpts(): XCUITestDriverOpts {
    return this.config.driverOpts;
  }

  private get resolvedSessionOpts(): XCUITestDriverOpts {
    return {
      ...this.sessionOpts,
      platformVersion: this.platformVersion,
    };
  }

  async determine(): Promise<DeviceDiscoveryResult> {
    // createFreshSimulator() sets this state
    this.createdSimulator = false;
    this.iosSdkVersion = null;
    this.platformVersion = this.sessionOpts.platformVersion;
    const isStrictHostMode = isStrictHostUtilityMode(this.sessionOpts);

    return await this.selectStrategy(isStrictHostMode).determine();
  }

  private selectStrategy(isStrictHostMode: boolean): DeviceDiscoveryStrategy {
    const strategies: DeviceDiscoveryStrategy[] = [
      {
        isApplicable: ({udid}) => udid?.toLowerCase() === UDID_AUTO,
        determine: async () => await this.determineDeviceWithAutoUdid(isStrictHostMode),
      },
      {
        isApplicable: ({udid}) => Boolean(udid),
        determine: async () => await this.determineDeviceWithExplicitUdid(isStrictHostMode),
      },
      {
        isApplicable: () => true,
        determine: async () => await this.determineSimulatorDevice(isStrictHostMode),
      },
    ];
    return strategies.find((strategy) => strategy.isApplicable(this.sessionOpts)) as DeviceDiscoveryStrategy;
  }

  private async setupSimulatorPlatformVersion(): Promise<void> {
    const iosSdkVersion = await getAndCheckIosSdkVersion();
    this.iosSdkVersion = iosSdkVersion;
    this.log.info(`iOS SDK Version set to '${iosSdkVersion}'`);
    if (!this.sessionOpts.platformVersion && iosSdkVersion) {
      this.log.info(
        `No platformVersion specified. Using the latest version Xcode supports: '${iosSdkVersion}'. ` +
          `This may cause problems if a simulator does not exist for this platform version.`,
      );
      this.platformVersion = normalizePlatformVersion(iosSdkVersion);
    }
  }

  private async ensurePlatformVersion(device: Simulator | RealDevice): Promise<void> {
    if (this.platformVersion) {
      return;
    }

    this.platformVersion = await device.getPlatformVersion();
    this.log.info(`No platformVersion specified. Using device version: '${this.platformVersion}'`);
  }

  /**
   * The selected or created simulator may have another version than the requested one, e.g. 18.2 for `18`.
   * The session must then use the version of that simulator.
   */
  private async usePlatformVersionOf(simulator: Simulator): Promise<void> {
    await this.ensurePlatformVersion(simulator);
    const simulatorVersion = await simulator.getPlatformVersion();
    if (simulatorVersion && simulatorVersion !== this.platformVersion) {
      this.log.info(
        `The requested platformVersion is '${this.platformVersion}'. ` +
          `Using the version of the simulator: '${simulatorVersion}'`,
      );
      this.platformVersion = simulatorVersion;
    }
  }

  private async createRealDeviceForUdid(udid: string): Promise<DeviceDiscoveryResult> {
    this.log.debug(`Creating iDevice object with udid '${udid}'`);
    const device = new RealDevice(udid, this.sessionOpts, this.log);
    await this.ensurePlatformVersion(device);
    return this.toResult({device, realDevice: true, udid});
  }

  private async determineDeviceWithAutoUdid(isStrictHostMode: boolean): Promise<DeviceDiscoveryResult> {
    if (isStrictHostMode) {
      throw new Error(
        `Automatic device selection requires macOS device discovery utilities. ` +
          `Set an explicit real-device 'appium:udid' when running from '${process.platform}'.`,
      );
    }

    try {
      const udid = await this.config.detectUdid();
      return await this.createRealDeviceForUdid(udid);
    } catch (err) {
      this.log.warn(
        `Cannot detect any connected real devices. Falling back to Simulator. Original error: ${
          (err as Error).message
        }`,
      );
      await this.setupSimulatorPlatformVersion();
      if (this.sessionOpts.enforceFreshSimulatorCreation) {
        return await this.createFreshSimulator();
      }

      const device = await this.config.getExistingSimulator(this.resolvedSessionOpts);
      if (!device) {
        throw this.log.errorWithException(
          `Cannot detect udid for ${this.sessionOpts.deviceName} Simulator running iOS ${this.platformVersion}`,
        );
      }
      await this.usePlatformVersionOf(device);
      return this.toResult({device, realDevice: false, udid: device.udid});
    }
  }

  private async determineDeviceWithExplicitUdid(isStrictHostMode: boolean): Promise<DeviceDiscoveryResult> {
    const udid = this.sessionOpts.udid as string;
    if (isStrictHostMode) {
      return await this.createRealDeviceForUdid(udid);
    }

    // Simulators exist on macOS only. They are checked first, so that simulator sessions never query real devices
    if (process.platform === 'darwin') {
      const simulatorDevice = await this.determineSimulatorWithExplicitUdid(udid);
      if (simulatorDevice) {
        return simulatorDevice;
      }
    }

    // If webDriverAgentUrl is set with a real device, assume the user prepared the device.
    if (!this.sessionOpts.webDriverAgentUrl) {
      const devices = await getConnectedDevices();
      this.log.debug(`Available real devices: ${devices.join(', ')}`);
      if (!devices.some((deviceUdid) => deviceUdid.toLowerCase() === udid.toLowerCase())) {
        throw new Error(`Unknown device or simulator UDID: '${udid}'`);
      }
    } else {
      this.log.debug(
        'Skipping checking of the real devices availability since the session specifies appium:webDriverAgentUrl',
      );
    }

    return await this.createRealDeviceForUdid(udid);
  }

  private async determineSimulatorWithExplicitUdid(udid: string): Promise<DeviceDiscoveryResult | null> {
    try {
      const devicesSetPath = this.sessionOpts.simulatorDevicesSetPath;
      // any platform: the udid identifies the simulator, whatever platformName says
      const entry = await findSimulatorByUdid(udid, devicesSetPath);
      if (!entry) {
        return null;
      }
      const requestedPlatform = normalizePlatformName(this.sessionOpts.platformName);
      if (entry.platform && entry.platform !== requestedPlatform) {
        this.log.warn(
          `The simulator '${udid}' is a ${entry.platform} simulator, but the platformName capability ` +
            `resolves to '${requestedPlatform}'. Make sure the platformName capability is correct.`,
        );
      }
      const device = await getSimulator(entry.udid, {
        devicesSetPath,
        logger: this.log as any,
      });
      await this.ensurePlatformVersion(device);
      return this.toResult({device, realDevice: false, udid});
    } catch {
      return null;
    }
  }

  private async determineSimulatorDevice(isStrictHostMode: boolean): Promise<DeviceDiscoveryResult> {
    this.log.info(
      `No real device udid has been provided in capabilities. ` + `Will select a matching simulator to run the test.`,
    );
    if (isStrictHostMode) {
      throw new Error(
        `A real-device 'appium:udid' is required when running from '${process.platform}' without ` +
          `macOS Simulator utilities.`,
      );
    }

    await this.setupSimulatorPlatformVersion();
    if (this.sessionOpts.enforceFreshSimulatorCreation) {
      this.log.debug(
        `New simulator is requested. If this is not wanted, set 'enforceFreshSimulatorCreation' capability to false`,
      );
    } else {
      const device = await this.config.getExistingSimulator(this.resolvedSessionOpts);
      if (device) {
        await this.usePlatformVersionOf(device);
        return this.toResult({device, realDevice: false, udid: device.udid});
      }
    }

    return await this.createFreshSimulator();
  }

  private async createFreshSimulator(): Promise<DeviceDiscoveryResult> {
    this.log.info('Using desired caps to create a new simulator');
    this.createdSimulator = true;
    const device = await this.config.createSimulator(this.resolvedSessionOpts);
    try {
      await this.usePlatformVersionOf(device);
    } catch (err) {
      // The driver never gets this simulator, so the session teardown cannot delete it
      this.log.debug(`Deleting the created simulator '${device.udid}', because its version cannot be read`);
      try {
        await device.delete();
      } catch (deleteErr) {
        this.log.warn(`Cannot delete the simulator '${device.udid}': ${(deleteErr as Error).message}`);
      }
      throw err;
    }
    return this.toResult({device, realDevice: false, udid: device.udid});
  }

  private toResult(result: Pick<DeviceDiscoveryResult, 'device' | 'realDevice' | 'udid'>): DeviceDiscoveryResult {
    return {
      ...result,
      createdSimulator: this.createdSimulator,
      iosSdkVersion: this.iosSdkVersion,
      platformVersion: this.platformVersion,
    };
  }
}
