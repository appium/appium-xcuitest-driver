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
      assert.strictEqual(pathInContainer, `${await fs.realpath(mntRoot)}/Documents/file.txt`);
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
      assert.strictEqual(pathInContainer, await fs.realpath(mntRoot));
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
      assert.strictEqual(pathInContainer, `${await fs.realpath(mntRoot)}/Documents/file.txt`);
      assert.strictEqual(containerType, null);
    });
    it('should raise an error if no container path', async function () {
      const mntRoot = await tempDir.openDir();
      await assert.rejects(parseContainerPath(driver, '@io.appium.example:documents', mntRoot));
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
      driver._device = {getDir: () => simRoot, getLogDir: () => '/Users/me/Library/Logs/CoreSimulator/UDID'} as any;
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

    for (const remotePath of ['', '.', 'x/..', '../data']) {
      it(`should refuse to delete the simulator data directory for '${remotePath}'`, async function () {
        await assert.rejects(driver.mobileDeleteFile(remotePath), errors.InvalidArgumentError);

        assert.strictEqual(rimrafStub.notCalled, true);
      });
    }
  });

  describe('simulator pull, push and delete', function () {
    const BUNDLE_ID = 'io.appium.example';
    const CONTAINER = `@${BUNDLE_ID}`;
    let driver: XCUITestDriver;
    let simRoot: string;
    let appRoot: string;
    let tmpRoot: string;
    let logRoot: string;

    const toBase64 = (text: string) => Buffer.from(text).toString('base64');
    const fromBase64 = (data: string) => Buffer.from(data, 'base64').toString();

    beforeEach(async function () {
      tmpRoot = await tempDir.openDir();
      simRoot = path.join(tmpRoot, 'data');
      appRoot = path.join(tmpRoot, 'app');
      logRoot = path.join(tmpRoot, 'logs');
      await fs.mkdir(simRoot);
      await fs.mkdir(appRoot);
      await fs.mkdir(logRoot);
      driver = new XCUITestDriver({} as any);
      driver.isSimulator = () => true;
      driver._device = {
        getDir: () => simRoot,
        getLogDir: () => logRoot,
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

    it('should only treat a path ending with a slash as a folder', async function () {
      const file = path.join(simRoot, 'data.db');
      await fs.writeFile(file, 'data');
      await fs.symlink(file, path.join(simRoot, 'data-link'));

      await fs.writeFile(path.join(appRoot, 'data.db'), 'data');

      for (const remotePath of ['data.db', 'data-link', `${CONTAINER}/data.db`]) {
        await assert.rejects(driver.pullFolder(remotePath), /does not exist/);
        await assert.rejects(driver.mobileDeleteFolder(remotePath), errors.InvalidArgumentError);
      }
      assert.deepStrictEqual((await fs.readdir(simRoot)).sort(), ['data-link', 'data.db']);
      assert.deepStrictEqual(await fs.readdir(appRoot), ['data.db']);
    });

    it('should not delete or empty the app bundle', async function () {
      await fs.symlink(tmpRoot, path.join(appRoot, 'up-link'));

      for (const type of ['', ':app']) {
        for (const name of ['', '.', 'x/..', 'up-link/app']) {
          await assert.rejects(driver.mobileDeleteFolder(`${CONTAINER}${type}/${name}`), errors.InvalidArgumentError);
        }
      }
      assert.deepStrictEqual(await fs.readdir(appRoot), ['up-link']);
    });

    for (const type of ['data', 'group.io.appium.example']) {
      it(`should empty the ${type} container instead of deleting it`, async function () {
        const metadata = '.com.apple.mobile_container_manager.metadata.plist';
        const outside = path.join(tmpRoot, 'outside');
        await fs.mkdirp(path.join(outside, 'kept'));
        for (const name of [metadata, 'file.txt', 'Documents/a.txt', 'Library/Caches/b', 'Library/Other/c']) {
          await fs.mkdirp(path.dirname(path.join(appRoot, name)));
          await fs.writeFile(path.join(appRoot, name), 'data');
        }
        await fs.symlink(outside, path.join(appRoot, 'tmp'));

        await driver.mobileDeleteFolder(`${CONTAINER}:${type}/`);

        assert.deepStrictEqual((await fs.readdir(appRoot)).sort(), [metadata, 'Documents', 'Library', 'tmp']);
        assert.deepStrictEqual(await fs.readdir(path.join(appRoot, 'Documents')), []);
        assert.deepStrictEqual(await fs.readdir(path.join(appRoot, 'Library')), ['Caches']);
        assert.strictEqual((await fs.lstat(path.join(appRoot, 'tmp'))).isDirectory(), true);
        assert.deepStrictEqual(await fs.readdir(outside), ['kept']);
      });
    }

    it('should keep an empty Library folder in a reset container', async function () {
      await fs.mkdirp(path.join(appRoot, 'Library', 'Application Support'));

      await driver.mobileDeleteFolder(`${CONTAINER}:data/`);

      assert.deepStrictEqual(await fs.readdir(appRoot), ['Library']);
      assert.deepStrictEqual(await fs.readdir(path.join(appRoot, 'Library')), []);
    });

    it('should handle the data root if the log folder is a dangling link', async function () {
      await fs.rimraf(logRoot);
      await fs.symlink(path.join(tmpRoot, 'missing'), logRoot);

      await fs.writeFile(path.join(simRoot, 'sample.txt'), 'data');

      assert.strictEqual(fromBase64(await driver.pullFile('sample.txt')), 'data');
      await driver.mobileDeleteFile('sample.txt');

      assert.deepStrictEqual(await fs.readdir(simRoot), []);
    });

    it('should not delete a container root as a file', async function () {
      await assert.rejects(driver.mobileDeleteFile(`${CONTAINER}:data/.`), errors.InvalidArgumentError);
      assert.strictEqual(await fs.exists(appRoot), true);
    });

    it('should not pull the whole simulator data root', async function () {
      for (const remotePath of ['', '.', 'x/..', '../data']) {
        await assert.rejects(driver.pullFolder(remotePath), errors.InvalidArgumentError);
      }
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

    describe('folders sharing a name prefix with the root', function () {
      let simSibling: string;

      beforeEach(async function () {
        simSibling = path.join(tmpRoot, 'data-backup', 'keep.txt');
        await fs.mkdirp(path.dirname(simSibling));
        await fs.writeFile(simSibling, 'keep');
      });

      it('should not be pulled from or deleted', async function () {
        await assert.rejects(driver.pullFile('../data-backup/keep.txt'), errors.InvalidArgumentError);
        await assert.rejects(driver.mobileDeleteFile('../data-backup/keep.txt'), errors.InvalidArgumentError);

        assert.strictEqual(await fs.exists(simSibling), true);
      });

      it('should not be pushed into', async function () {
        const remotePath = `${CONTAINER}/../app-x/planted.txt`;
        await assert.rejects(driver.pushFile(remotePath, toBase64('data')), errors.InvalidArgumentError);

        assert.strictEqual(await fs.exists(path.join(tmpRoot, 'app-x')), false);
      });
    });

    describe('links', function () {
      let outside: string;
      let secret: string;

      beforeEach(async function () {
        outside = path.join(tmpRoot, 'outside');
        secret = path.join(outside, 'secret.txt');
        await fs.mkdir(outside);
        await fs.writeFile(secret, 'secret');
        await fs.symlink(outside, path.join(appRoot, 'dir-link'));
        await fs.symlink(secret, path.join(appRoot, 'file-link'));
        await fs.symlink(outside, path.join(simRoot, 'dir-link'));
      });

      it('should not be followed out of the root on pull', async function () {
        for (const remotePath of [
          `${CONTAINER}/file-link`,
          `${CONTAINER}/dir-link/secret.txt`,
          'dir-link/secret.txt',
        ]) {
          await assert.rejects(driver.pullFile(remotePath), errors.InvalidArgumentError);
        }
        await assert.rejects(driver.pullFolder(`${CONTAINER}/dir-link`), errors.InvalidArgumentError);
      });

      it('should not be followed out of the root on push', async function () {
        await fs.symlink(path.join(outside, 'created'), path.join(appRoot, 'dangling-link'));

        await fs.symlink(path.join(outside, 'missing'), path.join(appRoot, 'dangling-dir'));

        for (const name of ['file-link', 'dir-link/new.txt', 'dangling-link', 'dangling-dir/new.txt']) {
          await assert.rejects(driver.pushFile(`${CONTAINER}/${name}`, toBase64('data')), errors.InvalidArgumentError);
        }
        assert.deepStrictEqual(await fs.readdir(outside), ['secret.txt']);
        assert.strictEqual(await fs.readFile(secret, 'utf8'), 'secret');
      });

      it('should not be followed out of the root on delete', async function () {
        for (const remotePath of [`${CONTAINER}/dir-link/secret.txt`, 'dir-link/secret.txt']) {
          await assert.rejects(driver.mobileDeleteFile(remotePath), errors.InvalidArgumentError);
        }
        assert.strictEqual(await fs.exists(secret), true);
      });

      it('should be deleted without their target', async function () {
        await driver.mobileDeleteFile(`${CONTAINER}/file-link`);
        await driver.mobileDeleteFolder(`${CONTAINER}/dir-link`);
        await driver.mobileDeleteFolder('dir-link');

        assert.deepStrictEqual(await fs.readdir(appRoot), []);
        assert.deepStrictEqual(await fs.readdir(simRoot), []);
        assert.strictEqual(await fs.readFile(secret, 'utf8'), 'secret');
      });

      it('should be deleted when dangling', async function () {
        const link = path.join(appRoot, 'dangling-link');
        await fs.symlink(path.join(outside, 'missing'), link);

        await driver.mobileDeleteFile(`${CONTAINER}/dangling-link`);

        assert.ok(!(await fs.readdir(appRoot)).includes('dangling-link'));
      });

      it('should not be followed by pulling their parent folder', async function () {
        const linkTypes: boolean[] = [];
        const zipPath = path.join(tmpRoot, 'links.zip');
        await fs.writeFile(zipPath, Buffer.from(await driver.pullFolder(`${CONTAINER}/`), 'base64'));
        await zip.readEntries(zipPath, async ({entry}) => {
          linkTypes.push(((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000);
        });

        // Both entries are stored as links, so no content from their targets is included
        assert.deepStrictEqual(linkTypes, [true, true]);
      });

      it('should not allow deleting the simulator data root', async function () {
        await fs.symlink(tmpRoot, path.join(simRoot, 'up-link'));

        await assert.rejects(driver.mobileDeleteFolder('up-link/data'), errors.InvalidArgumentError);
        assert.strictEqual(await fs.exists(simRoot), true);
      });

      it('should be followed inside the root', async function () {
        await fs.mkdir(path.join(appRoot, 'real'));
        await fs.symlink('real', path.join(appRoot, 'inner-link'));

        await driver.pushFile(`${CONTAINER}/inner-link/a.txt`, toBase64('a'));

        assert.strictEqual(await fs.readFile(path.join(appRoot, 'real', 'a.txt'), 'utf8'), 'a');
        assert.strictEqual(fromBase64(await driver.pullFile(`${CONTAINER}/inner-link/a.txt`)), 'a');
      });

      it('should be removed if the simulator log link points elsewhere', async function () {
        const library = path.join(simRoot, 'Library');
        await fs.mkdir(library);
        await fs.writeFile(path.join(library, 'keep.txt'), 'keep');
        await fs.symlink('..', path.join(library, 'Logs'));

        await driver.mobileDeleteFolder('Library/Logs');

        assert.deepStrictEqual(await fs.readdir(library), ['keep.txt']);
      });

      it('should find the simulator log link in any letter case', async function (t) {
        await fs.mkdir(path.join(simRoot, 'Library'));
        await fs.symlink(logRoot, path.join(simRoot, 'Library', 'Logs'));
        await fs.writeFile(path.join(logRoot, 'system.log'), 'log');
        if (!(await fs.exists(path.join(simRoot, 'library', 'logs')))) {
          return t.skip('the file system is case-sensitive');
        }

        await driver.mobileDeleteFolder('library/logs');

        assert.deepStrictEqual(await fs.readdir(logRoot), []);
        assert.deepStrictEqual(await fs.readdir(path.join(simRoot, 'Library')), ['Logs']);
      });

      it('should be followed to the simulator log folder', async function () {
        await fs.writeFile(path.join(logRoot, 'system.log'), 'log');
        await fs.mkdir(path.join(simRoot, 'Library'));
        await fs.symlink(logRoot, path.join(simRoot, 'Library', 'Logs'));

        assert.strictEqual(fromBase64(await driver.pullFile('Library/Logs/system.log')), 'log');

        await driver.mobileDeleteFolder('Library/Logs');

        assert.deepStrictEqual(await fs.readdir(logRoot), []);
        assert.deepStrictEqual(await fs.readdir(path.join(simRoot, 'Library')), ['Logs']);
        await fs.writeFile(path.join(logRoot, 'new.log'), 'new');
        assert.strictEqual(fromBase64(await driver.pullFile('Library/Logs/new.log')), 'new');
      });
    });
  });
});
