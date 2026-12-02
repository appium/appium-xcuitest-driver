#!/usr/bin/env node
/**
 * Image mounter script for mounting and unmounting Personalized Developer Disk Image on iOS devices
 * This script provides a CLI interface to mount/unmount DDI via remote XPC services
 */

import {promises as fs} from 'node:fs';
import path from 'node:path';

import {logger} from 'appium/support.js';

import {parseCliCommand} from './lib/cli.mjs';
const log = logger.getLogger('ImageMounter');

/**
 * ImageMounter class for managing image mounting and unmounting operations
 */
class ImageMounter {
  constructor() {
    this.remoteXPCModule = null;
  }

  async initializeRemoteXPC() {
    if (this.remoteXPCModule) {
      return this.remoteXPCModule;
    }

    try {
      this.remoteXPCModule = await import('appium-ios-remotexpc');
      return this.remoteXPCModule;
    } catch {
      throw new Error(
        'appium-ios-remotexpc is not installed. Please install it using:\n' +
          'npm install appium-ios-remotexpc\n\n' +
          'Note: This is a dependency of the XCUITest driver required for image mounting functionality.',
      );
    }
  }

  /**
   * @param {string} filePath
   * @param {string} fileType
   * @returns {Promise<string>}
   */
  async validateFile(filePath, fileType) {
    const absolutePath = path.resolve(filePath);

    try {
      const stat = await fs.stat(absolutePath);

      if (!stat.isFile()) {
        throw new Error(`${fileType} path is not a file: ${absolutePath}`);
      }

      return absolutePath;
    } catch (error) {
      if (/** @type {any} */ (error).code === 'ENOENT') {
        throw new Error(`${fileType} file not found: ${absolutePath}`, {cause: error});
      }
      throw error;
    }
  }

  /**
   * @param {string} [udid]
   * @returns {Promise<{usbmux: import('appium-ios-remotexpc').Usbmux, targetDevice: any}>}
   */
  async getTargetDevice(udid) {
    const {createUsbmux} = await this.initializeRemoteXPC();

    log.info('Connecting to usbmuxd...');
    const usbmux = await createUsbmux();

    const devices = await usbmux.listDevices();
    if (devices.length === 0) {
      await usbmux.close();
      throw new Error(
        'No iOS devices found. Ensure a device is connected, unlocked, and trusted. ' +
          'See https://appium.github.io/appium-xcuitest-driver/latest/preparation/real-device-config/ for details.',
      );
    }

    let targetDevice;
    if (udid) {
      targetDevice = devices.find((device) => device.Properties.SerialNumber === udid);
      if (!targetDevice) {
        await usbmux.close();
        throw new Error(
          `Device with UDID ${udid} not found. Available devices:\n` +
            devices.map((d) => `  - ${d.Properties.SerialNumber}`).join('\n'),
        );
      }
    } else {
      if (devices.length > 1) {
        log.warn(`Multiple devices found. Using first device: ${devices[0].Properties.SerialNumber}`);
        log.warn('Available devices:');
        devices.forEach((device) => log.warn(`  - ${device.Properties.SerialNumber}`));
        log.warn('Use --udid flag to specify a particular device.');
      }
      targetDevice = devices[0];
    }

    return {usbmux, targetDevice};
  }

  /**
   *
   * @param {string|undefined} udid
   * @param {(imageMounterService: any, deviceUdid: string) => Promise<void>} fn
   * @returns {Promise<void>}
   */
  async withImageMounterService(udid, fn) {
    const {usbmux, targetDevice} = await this.getTargetDevice(udid);
    const deviceUdid = targetDevice.Properties.SerialNumber;

    try {
      const remoteXPCModule = await this.initializeRemoteXPC();
      const {Services} = remoteXPCModule;

      log.info('Starting mobile image mounter service...');
      const imageMounterService = await Services.startMobileImageMounterService(deviceUdid);

      try {
        return await fn(imageMounterService, deviceUdid);
      } finally {
        await imageMounterService.cleanup();
      }
    } finally {
      await usbmux.close();
    }
  }

  /**
   * Mount Personalized Developer Disk Image on device
   * @param {string} imagePath - Path to the .dmg file
   * @param {string} manifestPath - Path to the BuildManifest.plist file
   * @param {string} trustCachePath - Path to the .trustcache file
   * @param {string} [udid] - Device UDID
   */
  async mount(imagePath, manifestPath, trustCachePath, udid) {
    const [validatedImagePath, validatedManifestPath, validatedTrustCachePath] = await Promise.all([
      this.validateFile(imagePath, 'Image (.dmg)'),
      this.validateFile(manifestPath, 'Build Manifest (.plist)'),
      this.validateFile(trustCachePath, 'Trust Cache (.trustcache)'),
    ]);

    await this.withImageMounterService(
      udid,
      async (/** @type {any} */ imageMounterService, /** @type {string} */ deviceUdid) => {
        log.info(`Mounting image on device: ${deviceUdid}`);

        if (await imageMounterService.isPersonalizedImageMounted()) {
          log.info('✅ Personalized image is already mounted on the device');
          return;
        }

        await imageMounterService.mount(validatedImagePath, validatedManifestPath, validatedTrustCachePath);

        log.info('✅ Image mounted successfully!');
      },
    );
  }

  /**
   * Unmount image from device
   * @param {string} [udid] - Device UDID
   * @param {string} [mountPath='/System/Developer'] - Mount path to unmount
   */
  async unmount(udid, mountPath = '/System/Developer') {
    await this.withImageMounterService(
      udid,
      async (/** @type {any} */ imageMounterService, /** @type {string} */ deviceUdid) => {
        log.info(`Unmounting image from device: ${deviceUdid}`);
        log.info(`Mount path: ${mountPath}`);

        await imageMounterService.unmountImage(mountPath);
        log.info('✅ Image unmounted successfully!');
      },
    );
  }
}

/**
 * CLI entry point
 */
async function main() {
  const imageMounter = new ImageMounter();
  const udidOption = {
    name: 'udid',
    short: 'u',
    arg: '<udid>',
    description: 'Target device UDID (optional, uses first device if not specified)',
  };

  const {command, options} = parseCliCommand({
    name: 'appium driver run xcuitest image-mounter',
    description: 'Mount and unmount Developer Disk Images on iOS devices',
    version: '1.0.0',
    footer: `
NOTE:
  This script requires the 'appium-ios-remotexpc' package to be installed.
  Install it using: npm install appium-ios-remotexpc`,
    commands: {
      mount: {
        description: 'Mount a Developer Disk Image on iOS device',
        options: [
          {name: 'image', short: 'i', arg: '<path>', required: true, description: 'Path to the .dmg image file'},
          {
            name: 'manifest',
            short: 'm',
            arg: '<path>',
            required: true,
            description: 'Path to the BuildManifest.plist file',
          },
          {name: 'trustcache', short: 't', arg: '<path>', required: true, description: 'Path to the .trustcache file'},
          udidOption,
        ],
        footer: `
EXAMPLES:
  # Mount Developer Disk Image
  appium driver run xcuitest image-mounter mount --image DeveloperDiskImage.dmg --manifest BuildManifest.plist --trustcache DeveloperDiskImage.trustcache

  # Mount on specific device
  appium driver run xcuitest image-mounter mount --image DeveloperDiskImage.dmg --manifest BuildManifest.plist --trustcache DeveloperDiskImage.trustcache --udid <udid>`,
      },
      unmount: {
        description: 'Unmount a Developer Disk Image from iOS device',
        options: [
          udidOption,
          {
            name: 'mount-path',
            short: 'p',
            arg: '<path>',
            description: 'Mount path to unmount',
            default: '/System/Developer',
          },
        ],
        footer: `
EXAMPLES:
  # Unmount from default path
  appium driver run xcuitest image-mounter unmount

  # Unmount from specific device
  appium driver run xcuitest image-mounter unmount --udid <udid>`,
      },
    },
  });

  if (command === 'mount') {
    await imageMounter.mount(options.image, options.manifest, options.trustcache, options.udid);
  } else if (command === 'unmount') {
    await imageMounter.unmount(options.udid, options.mountPath);
  } else {
    throw new Error(`Unhandled command '${command}'`);
  }
}

void main();
