import assert from 'node:assert/strict';
import path from 'node:path';
import {afterEach, beforeEach, describe, it} from 'node:test';

import type {CachedAppInfo} from '@appium/types';
import {fs, tempDir, zip} from 'appium/support.js';
import sinon from 'sinon';

import {onDownloadApp, onPostConfigureApp, unzipStream, unzipFile} from '../../lib/commands/helpers/app.js';
import {XCUITestDriver} from '../../lib/driver.js';
import {FIXTURE_APP_PATH} from '../setup.js';

describe('app-utils', function () {
  describe('unzipStream', function () {
    it('should unzip from stream', async function () {
      const tmpDir = await tempDir.openDir();
      let appRoot;
      let srcStream;
      try {
        const tmpSrc = path.join(tmpDir, 'temp.zip');
        await zip.toArchive(tmpSrc, {
          cwd: FIXTURE_APP_PATH,
        });
        srcStream = fs.createReadStream(tmpSrc);
        ({rootDir: appRoot} = await unzipStream(srcStream));
        assert.strictEqual(await fs.exists(path.resolve(appRoot, 'Info.plist')), true);
      } finally {
        await fs.rimraf(tmpDir);
        if (appRoot) {
          await fs.rimraf(appRoot);
        }
      }
    });

    it('should fail for invalid archives', async function () {
      const tmpDir = await tempDir.openDir();
      let srcStream;
      try {
        const tmpSrc = path.join(tmpDir, 'Info.plist');
        await fs.copyFile(path.join(FIXTURE_APP_PATH, 'Info.plist'), tmpSrc);
        srcStream = fs.createReadStream(tmpSrc);
        await assert.rejects(unzipStream(srcStream));
      } finally {
        await fs.rimraf(tmpDir);
      }
    });
  });

  describe('unzipFile', function () {
    it('should unzip from file', async function () {
      const tmpDir = await tempDir.openDir();
      let appRoot;
      try {
        const tmpSrc = path.join(tmpDir, 'temp.zip');
        await zip.toArchive(tmpSrc, {
          cwd: FIXTURE_APP_PATH,
        });
        ({rootDir: appRoot} = await unzipFile(tmpSrc));
        assert.strictEqual(await fs.exists(path.resolve(appRoot, 'Info.plist')), true);
      } finally {
        await fs.rimraf(tmpDir);
        if (appRoot) {
          await fs.rimraf(appRoot);
        }
      }
    });

    it('should fail for invalid archives', async function () {
      const tmpDir = await tempDir.openDir();
      try {
        const tmpSrc = path.join(tmpDir, 'Info.plist');
        await fs.copyFile(path.join(FIXTURE_APP_PATH, 'Info.plist'), tmpSrc);
        await assert.rejects(unzipFile(tmpSrc));
      } finally {
        await fs.rimraf(tmpDir);
      }
    });
  });

  describe('onDownloadApp', function () {
    it('should select an .ipa nested in a remote .zip on a real device', async function () {
      const sandbox = sinon.createSandbox();
      const tmpDir = await tempDir.openDir();
      let resultPath: string | undefined;
      try {
        const payloadDir = path.join(tmpDir, 'stage', 'Payload', 'FixtureApp.app');
        await fs.mkdirp(payloadDir);
        await fs.copyFile(path.join(FIXTURE_APP_PATH, 'Info.plist'), path.join(payloadDir, 'Info.plist'));
        const archiveRoot = path.join(tmpDir, 'archive', 'sub');
        await fs.mkdirp(archiveRoot);
        await zip.toArchive(path.join(archiveRoot, 'Foo.ipa'), {cwd: path.join(tmpDir, 'stage')});
        const zipPath = path.join(tmpDir, 'build.zip');
        await zip.toArchive(zipPath, {cwd: path.join(tmpDir, 'archive')});

        const driver = new XCUITestDriver({} as any);
        sandbox.stub(driver, 'isRealDevice').returns(true);
        resultPath = await onDownloadApp.call(driver, {
          url: 'http://example.com/build.zip',
          headers: {'content-disposition': 'attachment; filename="build.zip"'},
          stream: fs.createReadStream(zipPath),
        });
        assert.strictEqual(path.basename(resultPath), 'Foo.ipa');
        assert.strictEqual(await fs.exists(resultPath), true);
      } finally {
        sandbox.restore();
        await fs.rimraf(tmpDir);
        if (resultPath) {
          await fs.rimraf(path.dirname(resultPath));
        }
      }
    });

    for (const [disposition, expectedName] of [
      ['attachment; filename="Quoted.ipa"', 'Quoted.ipa'],
      ['attachment; filename=Unquoted.ipa', 'Unquoted.ipa'],
      [`attachment; filename="fallback.ipa"; filename*=UTF-8''My%20App.ipa`, 'My App.ipa'],
    ]) {
      it(`should name the downloaded .ipa after ${disposition}`, async function () {
        const sandbox = sinon.createSandbox();
        const tmpDir = await tempDir.openDir();
        let resultPath: string | undefined;
        try {
          const ipaPath = path.join(tmpDir, 'src.ipa');
          await fs.writeFile(ipaPath, 'ipa');
          const driver = new XCUITestDriver({} as any);
          sandbox.stub(driver, 'isRealDevice').returns(true);
          sandbox.stub(driver.appInfosCache, 'put').resolves();
          resultPath = await onDownloadApp.call(driver, {
            url: 'http://example.com/download',
            headers: {'content-disposition': disposition},
            stream: fs.createReadStream(ipaPath),
          });
          assert.strictEqual(path.basename(resultPath), expectedName);
        } finally {
          sandbox.restore();
          await fs.rimraf(tmpDir);
          if (resultPath) {
            await fs.rimraf(path.dirname(resultPath));
          }
        }
      });
    }
  });

  describe('onPostConfigureApp', function () {
    const APP_LINK = 'http://example.com/latest/Demo.ipa';
    let sandbox: sinon.SinonSandbox;
    let driver: XCUITestDriver;
    let tmpDir: string;

    beforeEach(async function () {
      sandbox = sinon.createSandbox();
      driver = new XCUITestDriver({} as any);
      sandbox.stub(driver, 'isRealDevice').returns(true);
      sandbox.stub(driver.appInfosCache, 'put').resolves();
      sandbox.stub(driver.appInfosCache, 'extractAppPlatforms').resolves(['iPhoneOS']);
      tmpDir = await tempDir.openDir();
    });

    afterEach(async function () {
      sandbox.restore();
      await fs.rimraf(tmpDir);
    });

    async function createFile(name: string, content: string): Promise<string> {
      const result = path.join(tmpDir, name);
      await fs.writeFile(result, content);
      return result;
    }

    async function toCachedAppInfo(fullPath: string): Promise<CachedAppInfo> {
      const packageHash = await fs.hash(fullPath);
      return {fullPath, packageHash, integrity: {file: packageHash}};
    }

    it('should use a new .ipa build downloaded from the same link', async function () {
      const cachedAppInfo = await toCachedAppInfo(await createFile('old.ipa', 'build 1'));
      const appPath = await createFile('new.ipa', 'build 2');

      assert.deepEqual(
        await onPostConfigureApp.call(driver, {cachedAppInfo, isUrl: true, originalAppLink: APP_LINK, appPath}),
        {appPath},
      );
    });

    it('should reuse the cached .ipa and delete the download if the build is the same', async function () {
      const cachedAppInfo = await toCachedAppInfo(await createFile('old.ipa', 'build 1'));
      const appPath = await createFile('new.ipa', 'build 1');
      const info = sandbox.stub(driver.log, 'info');

      assert.deepEqual(
        await onPostConfigureApp.call(driver, {cachedAppInfo, isUrl: true, originalAppLink: APP_LINK, appPath}),
        {appPath: cachedAppInfo.fullPath},
      );
      assert.equal(await fs.exists(appPath), false);
      // The download does not exist anymore
      sinon.assert.calledWith(info, sinon.match(APP_LINK));
      sinon.assert.neverCalledWith(info, sinon.match(appPath));
    });

    it('should not read the package if its hash is already known', async function () {
      const cachedAppInfo = await toCachedAppInfo(await createFile('old.ipa', 'build 1'));
      const appPath = await createFile('new.ipa', 'build 1');
      const hash = sandbox.spy(fs, 'hash');
      const options = {cachedAppInfo, isUrl: true, originalAppLink: APP_LINK, appPath};

      assert.deepEqual(await onPostConfigureApp.call(driver, {...options, packageHash: cachedAppInfo.packageHash}), {
        appPath: cachedAppInfo.fullPath,
      });
      sinon.assert.calledOnceWithExactly(hash, cachedAppInfo.fullPath!);
    });

    it('should not reuse a damaged cached .ipa', async function () {
      const cachedAppInfo = await toCachedAppInfo(await createFile('old.ipa', 'build 1'));
      await createFile('old.ipa', 'damaged');
      const appPath = await createFile('new.ipa', 'build 1');

      assert.deepEqual(
        await onPostConfigureApp.call(driver, {cachedAppInfo, isUrl: true, originalAppLink: APP_LINK, appPath}),
        {appPath},
      );
    });

    for (const appName of ['Demo.ipa', 'Demo.app']) {
      it(`should extract ${appName} from a local archive again only if the archive has changed`, async function () {
        const zipPath = path.join(tmpDir, 'build.zip');
        const srcDir = path.join(tmpDir, 'src');
        const isFolder = appName.endsWith('.app');
        const contentPath = isFolder ? path.join(appName, 'Info.plist') : appName;
        await fs.mkdirp(path.dirname(path.join(srcDir, contentPath)));
        const createZip = async (content: string) => {
          await fs.rimraf(zipPath);
          await fs.writeFile(path.join(srcDir, contentPath), content);
          await zip.toArchive(zipPath, {cwd: srcDir});
        };
        const configure = async (cachedAppInfo?: CachedAppInfo) => {
          const result = await onPostConfigureApp.call(driver, {
            cachedAppInfo,
            isUrl: false,
            originalAppLink: zipPath,
            appPath: zipPath,
          });
          assert.ok(result);
          return result.appPath;
        };

        await createZip('build 1');
        const extractedPath = await configure();
        try {
          const cachedAppInfo = {
            fullPath: extractedPath,
            packageHash: await fs.hash(zipPath),
            integrity: isFolder ? {folder: 1} : {file: await fs.hash(extractedPath)},
          };
          assert.equal(await configure(cachedAppInfo), extractedPath);
          assert.equal(await fs.exists(zipPath), true);

          await createZip('build 2');
          const updatedPath = await configure(cachedAppInfo);
          const updatedContentPath = isFolder ? path.join(updatedPath, 'Info.plist') : updatedPath;
          assert.equal(await fs.readFile(updatedContentPath, 'utf8'), 'build 2');
          await fs.rimraf(path.dirname(updatedPath));
        } finally {
          await fs.rimraf(path.dirname(extractedPath));
        }
      });
    }
  });
});
