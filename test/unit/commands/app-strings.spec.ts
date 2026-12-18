import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, before, after, beforeEach, afterEach, mock} from 'node:test';

import * as support from 'appium/support.js';
import sinon from 'sinon';

import type {XCUITestDriver as Driver} from '../../../lib/driver.js';

const {default: supportDefault, ...supportExports} = support as typeof support & {default?: unknown};
const {fs, plist, tempDir, zip} = supportExports;

// `tempDir` is an ES module namespace, so it cannot be stubbed with sinon. Mock the module instead
// and import the driver fresh so that it observes the mock (see simctl.spec.ts).
let currentOpenDir: () => Promise<string> = tempDir.openDir;

mock.module('appium/support.js', {
  defaultExport: supportDefault,
  namedExports: {
    ...supportExports,
    tempDir: {...tempDir, openDir: () => currentOpenDir()},
  },
});

function importFresh(specifier: string) {
  return import(`${specifier}?mock=app-strings`);
}

const {XCUITestDriver} = await importFresh('../../../lib/driver.js');

describe('app strings commands', function () {
  let root: string;
  let appPath: string;
  let driver: Driver;

  async function writeResource(relativePath: string, content: string | Buffer): Promise<void> {
    const dst = path.join(appPath, relativePath);
    await fs.mkdirp(path.dirname(dst));
    await fs.writeFile(dst, content);
  }

  before(async function () {
    root = await tempDir.openDir();
    appPath = path.join(root, 'Fixture.app');
    await writeResource('en.lproj/Localizable.strings', plist.createPlist({greeting: 'Hello', farewell: 'Bye'}, true));
    await writeResource(
      'en.lproj/Plurals.stringsdict',
      plist.createPlist({items: {NSStringLocalizedFormatKey: '%#@count@'}}, false),
    );
    await writeResource('en.lproj/Info.plist', plist.createPlist({ignored: 'yes'}, false));
    await writeResource('fr.lproj/Localizable.strings', plist.createPlist({greeting: 'Bonjour'}, true));
    await writeResource('fr.lproj/Menu.strings', plist.createPlist({open: 'Ouvrir'}, false));
    await writeResource('de.lproj/Broken.strings', 'this is not a plist');
    await writeResource('de.lproj/Localizable.strings', plist.createPlist({greeting: 'Hallo'}, true));
    await fs.writeFile(path.join(root, 'Outside.strings'), plist.createPlist({secret: 'leaked'}, false));
  });

  after(async function () {
    await fs.rimraf(root);
  });

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    driver.opts.app = appPath;
  });

  afterEach(function () {
    sinon.restore();
    currentOpenDir = tempDir.openDir;
  });

  async function getAppStrings(opts: {language?: string; stringFile?: string} = {}): Promise<Record<string, string>> {
    return await driver.execute('mobile: getAppStrings', [opts]);
  }

  describe('resource selection', function () {
    it('should merge every strings and stringsdict file of the English folder by default', async function () {
      const strings = await getAppStrings();
      assert.deepStrictEqual(Object.keys(strings).sort(), ['farewell', 'greeting', 'items']);
      assert.strictEqual(strings.greeting, 'Hello');
      assert.strictEqual(strings.farewell, 'Bye');
    });

    it('should serialize non-string values to JSON', async function () {
      const strings = await getAppStrings({language: 'en'});
      assert.deepStrictEqual(JSON.parse(strings.items), {NSStringLocalizedFormatKey: '%#@count@'});
    });

    it('should read the folder of the requested language', async function () {
      const strings = await getAppStrings({language: 'fr'});
      assert.deepStrictEqual(strings, {greeting: 'Bonjour', open: 'Ouvrir'});
    });

    it('should only read the requested string file', async function () {
      const strings = await getAppStrings({language: 'fr', stringFile: 'Menu.strings'});
      assert.deepStrictEqual(strings, {open: 'Ouvrir'});
    });

    it('should skip resources that cannot be parsed', async function () {
      const warnSpy = sinon.spy(driver.log, 'warn');
      const strings = await getAppStrings({language: 'de'});
      assert.deepStrictEqual(strings, {greeting: 'Hallo'});
      assert.strictEqual(warnSpy.calledOnce, true);
      assert.match(warnSpy.firstCall.args[0], /Broken\.strings/);
    });
  });

  describe('errors', function () {
    it('should fail when the app capability is not set', async function () {
      driver.opts.app = undefined;
      await assert.rejects(getAppStrings(), /not supported/);
    });

    it('should fail when the language folder does not exist', async function () {
      await assert.rejects(getAppStrings({language: 'ja'}), /ja\.lproj/);
    });

    it('should fail when the requested string file does not exist', async function () {
      await assert.rejects(getAppStrings({language: 'fr', stringFile: 'Missing.strings'}), /Missing\.strings/);
    });

    it('should refuse string files located outside of the app bundle', async function () {
      await assert.rejects(
        getAppStrings({language: 'en', stringFile: '../../Outside.strings'}),
        /expected to be located under/,
      );
    });
  });

  describe('archives', function () {
    let ipaPath: string;

    before(async function () {
      ipaPath = path.join(root, 'Fixture.ipa');
      await zip.toArchive(ipaPath, {cwd: root, pattern: 'Fixture.app/**/*'});
    });

    it('should extract the bundle, read its strings and remove the temporary folder', async function () {
      const extractionDir = path.join(root, 'extracted');
      await fs.mkdir(extractionDir);
      currentOpenDir = async () => extractionDir;
      driver.opts.app = ipaPath;
      const strings = await getAppStrings({language: 'fr', stringFile: 'Menu.strings'});
      assert.deepStrictEqual(strings, {open: 'Ouvrir'});
      assert.strictEqual(await fs.exists(extractionDir), false);
    });
  });
});
