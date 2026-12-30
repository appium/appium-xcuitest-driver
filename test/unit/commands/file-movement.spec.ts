import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it, beforeEach, afterEach} from 'node:test';

import {errors} from 'appium/driver.js';
import {fs, tempDir, zip} from 'appium/support.js';
import sinon from 'sinon';

import {parseContainerPath} from '../../../lib/commands/file-movement.js';
import {XCUITestDriver} from '../../../lib/driver.js';

describe('file-movement', function () {
  describe('parseContainerPath', function () {
    let driver: XCUITestDriver;

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
    });

    afterEach(function () {
      driver = null as any;
    });

    it('should parse with container', async function () {
      const mntRoot = await tempDir.openDir();
      const {bundleId, pathInContainer, containerType} = await parseContainerPath(
        driver,
        '@io.appium.example:app/Documents/file.txt',
        mntRoot,
      );

      assert.strictEqual(bundleId, 'io.appium.example');
      assert.strictEqual(pathInContainer, `${mntRoot}/Documents/file.txt`);
      assert.strictEqual(containerType, 'app');
    });
    it('should parse with container root', async function () {
      const mntRoot = await tempDir.openDir();
      const {bundleId, pathInContainer, containerType} = await parseContainerPath(
        driver,
        '@io.appium.example:documents/',
        mntRoot,
      );

      assert.strictEqual(bundleId, 'io.appium.example');
      assert.strictEqual(pathInContainer, mntRoot);
      assert.strictEqual(containerType, 'documents');
    });
    it('should parse without container', async function () {
      const mntRoot = await tempDir.openDir();
      const {bundleId, pathInContainer, containerType} = await parseContainerPath(
        driver,
        '@io.appium.example/Documents/file.txt',
        mntRoot,
      );

      assert.strictEqual(bundleId, 'io.appium.example');
      assert.strictEqual(pathInContainer, `${mntRoot}/Documents/file.txt`);
      assert.strictEqual(containerType, null);
    });
    it('should raise an error if no container path', async function () {
      const mntRoot = await tempDir.openDir();
      await assert.rejects(parseContainerPath(driver, '@io.appium.example:documents', mntRoot));
    });
    it('should accept container root with a trailing slash', async function () {
      const {pathInContainer} = await parseContainerPath(driver, '@io.appium.example:documents/', '/tmp/app/');
      assert.strictEqual(pathInContainer, '/tmp/app');
    });
    it('should reject sibling directories sharing the container root prefix', async function () {
      await assert.rejects(
        parseContainerPath(driver, '@io.appium.example:data/../app-secret/token.txt', '/tmp/app'),
        /expected to be a subpath/,
      );
    });
  });

  describe('mobileDeleteFile', function () {
    const simRoot = '/Users/me/Library/Developer/CoreSimulator/Devices/UDID/data';
    let driver: XCUITestDriver;
    let sandbox: sinon.SinonSandbox;
    let rimrafStub: sinon.SinonStub;

    beforeEach(function () {
      sandbox = sinon.createSandbox();
      driver = new XCUITestDriver({} as any);
      driver.isSimulator = () => true;
      driver._device = {getDir: () => simRoot} as any;
      sandbox.stub(fs, 'exists').resolves(true);
      rimrafStub = sandbox.stub(fs, 'rimraf').resolves();
    });

    afterEach(function () {
      sandbox.restore();
      driver = null as any;
    });

    it('should delete a file inside the simulator data directory', async function () {
      await driver.mobileDeleteFile('Library/foo.txt');

      assert.strictEqual(rimrafStub.calledOnceWithExactly(`${simRoot}/Library/foo.txt`), true);
    });

    for (const remotePath of ['', '.', '/', 'x/..', 'Library/..', '../data']) {
      it(`should refuse to delete the simulator data directory for '${remotePath}'`, async function () {
        await assert.rejects(driver.mobileDeleteFile(remotePath), errors.InvalidArgumentError);
        await assert.rejects(driver.mobileDeleteFolder(remotePath), errors.InvalidArgumentError);

        assert.strictEqual(rimrafStub.notCalled, true);
      });
    }

    it('should refuse to delete a file in a sibling directory sharing the simulator root prefix', async function () {
      await assert.rejects(driver.mobileDeleteFile('../data-secret/token.txt'), /expected to be a subpath/);

      assert.strictEqual(rimrafStub.notCalled, true);
    });
  });

  describe('simulator pull, push and delete', function () {
    const BUNDLE_ID = 'io.appium.example';
    const CONTAINER = `@${BUNDLE_ID}`;
    let driver: XCUITestDriver;
    let simRoot: string;
    let appRoot: string;
    let tmpRoot: string;

    const toBase64 = (text: string) => Buffer.from(text).toString('base64');
    const fromBase64 = (data: string) => Buffer.from(data, 'base64').toString();

    beforeEach(async function () {
      tmpRoot = await tempDir.openDir();
      simRoot = path.join(tmpRoot, 'data');
      appRoot = path.join(tmpRoot, 'app');
      await fs.mkdir(simRoot);
      await fs.mkdir(appRoot);
      driver = new XCUITestDriver({} as any);
      driver.isSimulator = () => true;
      driver._device = {
        getDir: () => simRoot,
        getAppContainer: async (bundleId: string) => {
          assert.strictEqual(bundleId, BUNDLE_ID);
          return appRoot;
        },
      } as any;
    });

    afterEach(async function () {
      await fs.rimraf(tmpRoot);
    });

    it('should push a file into the app container and pull it back', async function () {
      const text = `random string data ${Math.random()}`;
      await driver.pushFile(`${CONTAINER}/Documents/remote.txt`, toBase64(text));

      assert.strictEqual(await fs.readFile(path.join(appRoot, 'Documents', 'remote.txt'), 'utf8'), text);
      assert.strictEqual(fromBase64(await driver.pullFile(`${CONTAINER}/Documents/remote.txt`)), text);
    });

    it('should pull a file relative to the simulator data root', async function () {
      await fs.writeFile(path.join(simRoot, 'PkgInfo'), 'APPL????');
      assert.strictEqual(fromBase64(await driver.pullFile('PkgInfo')), 'APPL????');
    });

    it('should delete a pushed file, so it cannot be pulled anymore', async function () {
      const remotePath = `${CONTAINER}/remote.txt`;
      await driver.pushFile(remotePath, toBase64('data'));
      await driver.mobileDeleteFile(remotePath);

      assert.strictEqual(await fs.exists(path.join(appRoot, 'remote.txt')), false);
      await assert.rejects(driver.pullFile(remotePath), /does not exist/);
    });

    it('should not pull a file that does not exist', async function () {
      await assert.rejects(driver.pullFile('Library/AddressBook/nothere.txt'), /does not exist/);
      await assert.rejects(driver.pullFile(`${CONTAINER}/nothere.txt`), /does not exist/);
    });

    it('should not pull a host file given by its absolute path', async function () {
      const hostFile = path.join(tmpRoot, 'host-secret.txt');
      await fs.writeFile(hostFile, 'secret');
      // The path is resolved inside the simulator root, where this file does not exist
      await assert.rejects(driver.pullFile(hostFile), /does not exist/);
    });

    it('should not pull items outside of the simulator data root or the app container', async function () {
      await fs.writeFile(path.join(tmpRoot, 'outside.txt'), 'secret');
      await assert.rejects(driver.pullFile('../outside.txt'), /expected to be a subpath/);
      await assert.rejects(driver.pullFile(`${CONTAINER}/../outside.txt`), /expected to be a subpath/);
    });

    it('should not pull a folder that does not exist', async function () {
      await assert.rejects(driver.pullFolder('Library/Rollodex'), /does not exist/);
    });

    it('should not pull a host folder given by its absolute path', async function () {
      await assert.rejects(driver.pullFolder(tmpRoot), /does not exist/);
    });

    for (const remotePath of ['', '.', '/', 'x/..', 'Library/..', '../data']) {
      it(`should refuse to pull the simulator data directory for '${remotePath}'`, async function () {
        await assert.rejects(driver.pullFolder(remotePath), errors.InvalidArgumentError);
      });
    }

    it('should pull the app container root folder as a zip archive', async function () {
      await fs.writeFile(path.join(appRoot, 'root.txt'), 'root');

      const zipPath = path.join(tmpRoot, 'app-root.zip');
      const extractedPath = path.join(tmpRoot, 'app-root-extracted');
      await fs.writeFile(zipPath, Buffer.from(await driver.pullFolder(`${CONTAINER}/`), 'base64'));
      await fs.mkdir(extractedPath);
      await zip.extractAllTo(zipPath, extractedPath);

      assert.deepStrictEqual(await fs.readdir(extractedPath), ['root.txt']);
      assert.strictEqual(await fs.readFile(path.join(extractedPath, 'root.txt'), 'utf8'), 'root');
    });

    it('should pull the content of a folder as a zip archive', async function () {
      const folder = path.join(simRoot, 'Library', 'AddressBook');
      await fs.mkdirp(folder);
      await fs.writeFile(path.join(folder, 'a.txt'), 'a');
      await fs.writeFile(path.join(folder, 'b.txt'), 'b');

      const zipPath = path.join(tmpRoot, 'data.zip');
      const extractedPath = path.join(tmpRoot, 'extracted');
      await fs.writeFile(zipPath, Buffer.from(await driver.pullFolder('Library/AddressBook'), 'base64'));
      await fs.mkdir(extractedPath);
      await zip.extractAllTo(zipPath, extractedPath);

      assert.deepStrictEqual((await fs.readdir(extractedPath)).sort(), ['a.txt', 'b.txt']);
      assert.strictEqual(await fs.readFile(path.join(extractedPath, 'a.txt'), 'utf8'), 'a');
    });
  });
});
