import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readdir, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {describe, it, beforeEach, afterEach} from 'node:test';

import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {InstallationProxyClient} from '../../../lib/device/installation-proxy-client.js';
import {XCUITestDriver} from '../../../lib/driver.js';
import {FIXTURE_APP_BUNDLE_ID, FIXTURE_APP_PATH} from '../../setup.js';

const SIMULATOR_UDID = 'F2E4C9A1-7B3D-4E5F-8A6B-1C2D3E4F5A6B';
const REAL_DEVICE_UDID = '00008120-001A2C3E0E87801E';

describe('app management commands', function () {
  const driver = new XCUITestDriver({} as any);
  let mockDriver: sinon.SinonMock;

  beforeEach(function () {
    mockDriver = sinon.mock(driver);
  });

  afterEach(function () {
    mockDriver.verify();
  });

  describe('mobile: launchApp', function () {
    it('should not make the app the application under test by default', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/wda/apps/launch', 'POST', {bundleId: 'com.test.app'});
      await driver.execute('mobile: launchApp', {bundleId: 'com.test.app'});
    });

    it('should make the app the application under test if asAppUnderTest is enabled', async function () {
      mockDriver
        .expects('proxyCommand')
        .once()
        .withExactArgs('/wda/apps/launch', 'POST', {
          bundleId: 'com.test.app',
          arguments: ['-AppleLanguages', '(ja)'],
          environment: {a: 'b'},
          asAppUnderTest: true,
        });
      await driver.execute('mobile: launchApp', {
        bundleId: 'com.test.app',
        arguments: ['-AppleLanguages', '(ja)'],
        environment: {a: 'b'},
        asAppUnderTest: true,
      });
    });

    it('should not pass asAppUnderTest to WDA if it is disabled', async function () {
      mockDriver.expects('proxyCommand').once().withExactArgs('/wda/apps/launch', 'POST', {bundleId: 'com.test.app'});
      await driver.execute('mobile: launchApp', {bundleId: 'com.test.app', asAppUnderTest: false});
    });
  });
  describe('background', function () {
    let proxy: sinon.SinonStub;

    beforeEach(function () {
      proxy = sinon.stub(driver, 'proxyCommand').resolves();
    });

    afterEach(function () {
      proxy.restore();
    });

    const restoredAfter = (duration: number) => [['/wda/deactivateApp', 'POST', {duration}, true]];
    const keptInBackground = [['/wda/homescreen', 'POST', {}, false]];

    for (const [title, seconds, expected] of [
      ['a number of seconds', 5, restoredAfter(5)],
      ['zero seconds', 0, restoredAfter(0)],
      ['a string with a number of seconds', '5', restoredAfter(5)],
      ['a string with a fraction of seconds', '0.5', restoredAfter(0.5)],
      ['a negative number', -1, keptInBackground],
      ['a string with a negative number', '-1', keptInBackground],
      ['no value', undefined, keptInBackground],
      ['null', null, keptInBackground],
      ['a timeout in milliseconds', {timeout: 5000}, restoredAfter(5)],
      ['a timeout string in milliseconds', {timeout: '5000'}, restoredAfter(5)],
      ['a null timeout', {timeout: null}, keptInBackground],
      ['a negative timeout', {timeout: -2}, keptInBackground],
    ] as const) {
      it(`should accept ${title}`, async function () {
        await driver.background(seconds as any);

        assert.deepStrictEqual(proxy.args, expected);
      });
    }

    for (const seconds of ['five', {timeout: 'five'}]) {
      it(`should reject ${JSON.stringify(seconds)}`, async function () {
        await assert.rejects(driver.background(seconds as any), errors.InvalidArgumentError);

        assert.strictEqual(proxy.notCalled, true);
      });
    }

    it('should restore the app after the given seconds of mobile: backgroundApp', async function () {
      await driver.execute('mobile: backgroundApp', {seconds: '2'});

      assert.deepStrictEqual(proxy.args, restoredAfter(2));
    });
  });

  describe('on a device', function () {
    const sandbox = sinon.createSandbox();
    const originalHelpers = driver.helpers;
    let proxy: sinon.SinonStub;

    beforeEach(function () {
      proxy = sandbox.stub(driver, 'proxyCommand');
    });

    afterEach(function () {
      sandbox.restore();
      driver.helpers = originalHelpers;
      driver._device = undefined as any;
      driver.opts.appPushTimeout = undefined;
    });

    // The fake is not a BaseSimulator; these commands only tell devices apart by isRealDevice().
    const useSimulator = (methods: Record<string, sinon.SinonStub> = {}) => {
      driver._device = {udid: SIMULATOR_UDID, ...methods} as any;
    };
    /** A stub that resolves to `value` only when called with exactly `args`. */
    const resolvingFor = (args: unknown[], value: unknown) => {
      const stub = sandbox.stub();
      stub.withArgs(...args).resolves(value);
      return stub;
    };
    const useRealDevice = (methods: Record<string, sinon.SinonStub> = {}) => {
      driver._device = {udid: REAL_DEVICE_UDID, devicectl: {}, ...methods} as any;
    };

    describe('mobileInstallApp', function () {
      let installApp: sinon.SinonStub;

      beforeEach(function () {
        // base-driver seals `helpers`, so give it a plain, stubbable clone here.
        driver.helpers = {...originalHelpers};
        sandbox.stub(driver.helpers, 'configureApp').resolves(FIXTURE_APP_PATH);
        installApp = sandbox.stub().resolves();
        driver.opts.appPushTimeout = 300000;
      });

      const withInstalledVersion = (installedVersion: string, candidateVersion: string) => {
        useSimulator({
          installApp,
          isAppInstalled: resolvingFor([FIXTURE_APP_BUNDLE_ID], true),
          appInfo: resolvingFor([FIXTURE_APP_BUNDLE_ID], {CFBundleVersion: installedVersion}),
        });
        sandbox.stub(driver.appInfosCache, 'extractBundleVersion').resolves(candidateVersion);
      };

      it('should install the app under its bundle id with the appPushTimeout capability', async function () {
        useSimulator({installApp});

        await driver.execute('mobile: installApp', {app: 'https://example.com/FixtureApp.zip'});

        assert.strictEqual(
          (driver.helpers.configureApp as sinon.SinonStub).firstCall.args[0],
          'https://example.com/FixtureApp.zip',
        );
        assert.deepStrictEqual(installApp.args, [[FIXTURE_APP_PATH, FIXTURE_APP_BUNDLE_ID, {timeoutMs: 300000}]]);
      });

      it('should prefer timeoutMs over the appPushTimeout capability', async function () {
        useSimulator({installApp});

        await driver.execute('mobile: installApp', {app: FIXTURE_APP_PATH, timeoutMs: 60000});

        assert.deepStrictEqual(installApp.args, [[FIXTURE_APP_PATH, FIXTURE_APP_BUNDLE_ID, {timeoutMs: 60000}]]);
      });

      it('should reject an app path that does not exist without installing it', async function () {
        const missingApp = path.join(os.tmpdir(), 'xcuitest-missing-app', 'Missing.app');
        (driver.helpers.configureApp as sinon.SinonStub).resolves(missingApp);
        useSimulator({installApp});
        const extractBundleId = sandbox.spy(driver.appInfosCache, 'extractBundleId');

        await assert.rejects(driver.mobileInstallApp(missingApp), (err: Error) => err.message.includes(missingApp));
        assert.strictEqual(extractBundleId.notCalled, true);
        assert.strictEqual(installApp.notCalled, true);
      });

      it('should skip the installation with checkVersion if the installed version is the same', async function () {
        withInstalledVersion('10', '10');

        await driver.execute('mobile: installApp', {app: FIXTURE_APP_PATH, checkVersion: true});

        assert.strictEqual(installApp.notCalled, true);
      });

      it('should skip the installation with checkVersion if the installed version is higher', async function () {
        withInstalledVersion('10', '9');

        await driver.execute('mobile: installApp', {app: FIXTURE_APP_PATH, checkVersion: true});

        assert.strictEqual(installApp.notCalled, true);
      });

      it('should upgrade the app with checkVersion if the candidate version is higher', async function () {
        withInstalledVersion('9', '10');

        await driver.execute('mobile: installApp', {app: FIXTURE_APP_PATH, checkVersion: true});

        assert.deepStrictEqual(installApp.args, [[FIXTURE_APP_PATH, FIXTURE_APP_BUNDLE_ID, {timeoutMs: 300000}]]);
      });

      it('should install the app with checkVersion if it is not installed yet', async function () {
        useSimulator({installApp, isAppInstalled: sandbox.stub().resolves(false)});

        await driver.execute('mobile: installApp', {app: FIXTURE_APP_PATH, checkVersion: true});

        assert.deepStrictEqual(installApp.args, [[FIXTURE_APP_PATH, FIXTURE_APP_BUNDLE_ID, {timeoutMs: 300000}]]);
      });

      it('should pass the strategy of installApp as checkVersion', async function () {
        withInstalledVersion('10', '10');

        await driver.installApp(FIXTURE_APP_PATH, {strategy: true});

        assert.strictEqual(installApp.notCalled, true);
      });
    });

    describe('mobileRemoveApp', function () {
      it('should return true once the app is removed', async function () {
        const removeApp = sandbox.stub().resolves();
        useSimulator({removeApp});

        assert.strictEqual(await driver.execute('mobile: removeApp', {bundleId: 'com.example.App'}), true);
        assert.deepStrictEqual(removeApp.args, [['com.example.App']]);
      });

      it('should return false and log the original error if the removal fails', async function () {
        useSimulator({removeApp: sandbox.stub().rejects(new Error('The app is not installed'))});
        const warn = sandbox.stub(driver.log, 'warn');

        assert.strictEqual(await driver.execute('mobile: removeApp', {bundleId: 'com.example.App'}), false);
        sinon.assert.calledWithMatch(warn, /'com\.example\.App'.*The app is not installed/);
      });
    });

    describe('mobileKillApp', function () {
      it('should reject on a simulator', async function () {
        useSimulator();

        await assert.rejects(driver.execute('mobile: killApp', {bundleId: 'com.example.App'}), /real device/);
      });

      it('should return the result of the real device', async function () {
        const terminateApp = sandbox.stub().resolves(true);
        useRealDevice({terminateApp});

        assert.strictEqual(await driver.execute('mobile: killApp', {bundleId: 'com.example.App'}), true);
        assert.deepStrictEqual(terminateApp.args, [['com.example.App']]);
      });
    });

    describe('mobileListApps', function () {
      let client: {listApplications: sinon.SinonStub; close: sinon.SinonStub};
      let createClient: sinon.SinonStub;
      const facade = {udid: REAL_DEVICE_UDID};

      beforeEach(function () {
        client = {listApplications: sandbox.stub(), close: sandbox.stub().resolves()};
        createClient = sandbox.stub(InstallationProxyClient, 'create').resolves(client as any);
        sandbox.stub(driver, 'remoteXPCFacade').get(() => facade);
      });

      it('should reject on a simulator without opening the installation proxy', async function () {
        useSimulator();

        await assert.rejects(driver.execute('mobile: listApps', {}), /real device/);
        assert.strictEqual(createClient.notCalled, true);
      });

      it('should return the apps of the given type with the given attributes', async function () {
        useRealDevice();
        const apps = {
          'com.apple.Preferences': {CFBundleIdentifier: 'com.apple.Preferences', CFBundleName: 'Settings'},
        };
        client.listApplications.resolves(apps);

        const result = await driver.execute('mobile: listApps', {
          applicationType: 'System',
          returnAttributes: ['CFBundleName'],
        });

        assert.deepStrictEqual(result, apps);
        assert.strictEqual(createClient.firstCall.args[0], REAL_DEVICE_UDID);
        assert.strictEqual(createClient.firstCall.args[1].facade, facade);
        assert.deepStrictEqual(client.listApplications.args, [
          [{applicationType: 'System', returnAttributes: ['CFBundleName']}],
        ]);
        assert.strictEqual(client.close.calledOnce, true);
      });

      it('should request user and system apps together with Any', async function () {
        useRealDevice();
        const apps = {
          'com.example.app': {CFBundleIdentifier: 'com.example.app'},
          'com.apple.Preferences': {CFBundleIdentifier: 'com.apple.Preferences'},
        };
        client.listApplications.resolves(apps);

        const result = await driver.mobileListApps('Any', ['CFBundleIdentifier']);

        assert.deepStrictEqual(result, apps);
        assert.deepStrictEqual(client.listApplications.args, [
          [{applicationType: 'Any', returnAttributes: ['CFBundleIdentifier']}],
        ]);
        assert.strictEqual(client.close.calledOnce, true);
      });

      it('should list user apps by default', async function () {
        useRealDevice();
        client.listApplications.resolves({});

        await driver.mobileListApps();

        assert.deepStrictEqual(client.listApplications.args, [
          [{applicationType: 'User', returnAttributes: undefined}],
        ]);
      });

      it('should close the installation proxy if listing fails', async function () {
        useRealDevice();
        client.listApplications.rejects(new Error('browse failed'));

        await assert.rejects(driver.mobileListApps(), /browse failed/);
        assert.strictEqual(client.close.calledOnce, true);
      });
    });

    describe('mobileClearApp', function () {
      const metadataFile = '.com.apple.mobile_container_manager.metadata.plist';
      let dataRoot: string;
      let getAppContainer: sinon.SinonStub;

      beforeEach(async function () {
        dataRoot = await mkdtemp(path.join(os.tmpdir(), 'xcuitest-app-data-'));
        getAppContainer = resolvingFor(['com.example.App', 'data'], dataRoot);
        proxy.withArgs('/wda/apps/terminate', 'POST', {bundleId: 'com.example.App'}).resolves(true);
      });

      afterEach(async function () {
        await rm(dataRoot, {recursive: true, force: true});
      });

      it('should reject on a real device without looking up the data container', async function () {
        useRealDevice({getAppContainer});

        await assert.rejects(
          driver.execute('mobile: clearApp', {bundleId: 'com.example.App'}),
          errors.NotImplementedError,
        );
        assert.strictEqual(getAppContainer.notCalled, true);
      });

      it('should return false without terminating the app if the data container does not exist', async function () {
        await rm(dataRoot, {recursive: true, force: true});
        useSimulator({getAppContainer});

        assert.strictEqual(await driver.execute('mobile: clearApp', {bundleId: 'com.example.App'}), false);
        assert.strictEqual(proxy.notCalled, true);
      });

      it('should return false after terminating the app if the data container is empty', async function () {
        useSimulator({getAppContainer});

        assert.strictEqual(await driver.execute('mobile: clearApp', {bundleId: 'com.example.App'}), false);
        assert.deepStrictEqual(proxy.args, [['/wda/apps/terminate', 'POST', {bundleId: 'com.example.App'}]]);
      });

      it('should terminate the app and delete everything inside its data container', async function () {
        await mkdir(path.join(dataRoot, 'Documents'));
        await writeFile(path.join(dataRoot, 'Documents', 'notes.txt'), 'notes');
        await mkdir(path.join(dataRoot, 'Library', 'Preferences'), {recursive: true});
        await writeFile(path.join(dataRoot, 'Library', 'Preferences', 'com.example.App.plist'), '');
        useSimulator({getAppContainer});

        assert.strictEqual(await driver.execute('mobile: clearApp', {bundleId: 'com.example.App'}), true);
        assert.deepStrictEqual(proxy.args, [['/wda/apps/terminate', 'POST', {bundleId: 'com.example.App'}]]);
        assert.deepStrictEqual(await readdir(dataRoot), []);
      });

      it('should keep the container metadata file', async function () {
        await writeFile(path.join(dataRoot, metadataFile), '');
        await mkdir(path.join(dataRoot, 'Documents'));
        useSimulator({getAppContainer});

        assert.strictEqual(await driver.execute('mobile: clearApp', {bundleId: 'com.example.App'}), true);
        assert.deepStrictEqual(await readdir(dataRoot), [metadataFile]);
      });

      it('should return false if the data container only has the metadata file', async function () {
        await writeFile(path.join(dataRoot, metadataFile), '');
        useSimulator({getAppContainer});

        assert.strictEqual(await driver.execute('mobile: clearApp', {bundleId: 'com.example.App'}), false);
        assert.deepStrictEqual(await readdir(dataRoot), [metadataFile]);
      });
    });

    describe('WDA app commands', function () {
      it('should return whether WDA terminated the app', async function () {
        proxy.resolves(false);

        assert.strictEqual(await driver.execute('mobile: terminateApp', {bundleId: 'com.example.App'}), false);
        assert.deepStrictEqual(proxy.args, [['/wda/apps/terminate', 'POST', {bundleId: 'com.example.App'}]]);
      });

      it('should return the app state reported by WDA', async function () {
        proxy.resolves(4);

        assert.strictEqual(await driver.execute('mobile: queryAppState', {bundleId: 'com.example.App'}), 4);
        assert.deepStrictEqual(proxy.args, [['/wda/apps/state', 'POST', {bundleId: 'com.example.App'}]]);
      });

      it('should activate the app through WDA', async function () {
        proxy.resolves(null);

        await driver.execute('mobile: activateApp', {bundleId: 'com.example.App'});

        assert.deepStrictEqual(proxy.args, [['/wda/apps/activate', 'POST', {bundleId: 'com.example.App'}]]);
      });

      it('should launch the app with the arguments and environment of activateApp', async function () {
        proxy.resolves(null);

        await driver.activateApp('com.example.App', {
          arguments: ['-AppleLanguages', '(ja)'],
          environment: {LANG: 'ja_JP.UTF-8'},
        });

        assert.deepStrictEqual(proxy.args, [
          [
            '/wda/apps/launch',
            'POST',
            {bundleId: 'com.example.App', arguments: ['-AppleLanguages', '(ja)'], environment: {LANG: 'ja_JP.UTF-8'}},
          ],
        ]);
      });
    });
  });
});
