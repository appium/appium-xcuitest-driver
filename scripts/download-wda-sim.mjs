import {deprecate} from 'node:util';

import {getWDAPrebuiltPackage} from './download-wda.mjs';
import {parseCli} from './lib/cli.mjs';

const DEPRECATION_MESSAGE =
  "[DEPRECATED] 'download-wda-sim' is deprecated. " +
  "Use 'appium driver run xcuitest download-wda -- --kind=sim --platform=<platform> --outdir=<outdir>' instead.";

async function main() {
  const oldHandler = deprecate(async (/** @type {DownloadOptions} */ options) => {
    await getWDAPrebuiltPackage({...options, kind: 'sim'});
  }, DEPRECATION_MESSAGE);

  /** @type {DownloadOptions} */
  const options = parseCli({
    name: 'appium driver run xcuitest download-wda-sim',
    description: 'Download a prebuilt WebDriverAgentRunner for iOS/tvOS simulator',
    banner: DEPRECATION_MESSAGE,
    options: [
      {name: 'outdir', arg: '<path>', required: true, description: 'Destination directory to download and unpack into'},
      {name: 'platform', arg: '<platform>', required: true, description: 'Target platform (e.g. iOS or tvOS)'},
    ],
    footer: `
EXAMPLES:
  # Download WDA for iOS simulator
  appium driver run xcuitest download-wda-sim -- --outdir ./wda-sim --platform iOS

  # Download WDA for tvOS simulator
  appium driver run xcuitest download-wda-sim -- --outdir ./wda-sim-tvos --platform tvOS`,
  });

  await oldHandler(options);
}

await main();

/**
 * @typedef {Object} DownloadOptions
 * @property {string} outdir
 * @property {string} platform
 */
