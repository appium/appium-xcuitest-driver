import assert from 'node:assert/strict';
import {describe, it, afterEach, beforeEach} from 'node:test';

import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

const REAL_DEVICE_UDID = '00008110-001A2C3E0E68801E';
const SIMULATOR_UDID = 'B8D3C1A2-5E4F-4A6B-9C7D-0E1F2A3B4C5D';
// kHIDPage_Consumer and kHIDUsage_Csmr_VolumeIncrement
const CONSUMER_PAGE = 0x0c;
const VOLUME_UP_USAGE = 0xe9;

describe('iohid commands', function () {
  let sandbox: sinon.SinonSandbox;
  let driver: XCUITestDriver;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    driver = new XCUITestDriver({} as any);
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('mobilePerformIoHidEvent', function () {
    let proxyStub: sinon.SinonStub;

    beforeEach(function () {
      // Duo routing is only considered on simulators, so a real device always goes through WDA
      sandbox.stub(driver, 'isSimulator').returns(false);
      proxyStub = sandbox.stub(driver, 'proxyCommand').resolves();
    });

    it('should send the page, usage and duration to WDA', async function () {
      await driver.execute('mobile: performIoHidEvent', {
        page: CONSUMER_PAGE,
        usage: VOLUME_UP_USAGE,
        durationSeconds: 0.005,
      });

      sinon.assert.calledOnceWithExactly(proxyStub, '/wda/performIoHidEvent', 'POST', {
        page: CONSUMER_PAGE,
        usage: VOLUME_UP_USAGE,
        duration: 0.005,
      });
    });

    it('should send a duration given as a string as a number', async function () {
      await driver.mobilePerformIoHidEvent(CONSUMER_PAGE, VOLUME_UP_USAGE, '1.5');

      sinon.assert.calledOnceWithExactly(proxyStub, '/wda/performIoHidEvent', 'POST', {
        page: CONSUMER_PAGE,
        usage: VOLUME_UP_USAGE,
        duration: 1.5,
      });
    });

    it('should accept the zero page and usage', async function () {
      await driver.mobilePerformIoHidEvent(0, 0, 0.005);

      sinon.assert.calledOnceWithExactly(proxyStub, '/wda/performIoHidEvent', 'POST', {
        page: 0,
        usage: 0,
        duration: 0.005,
      });
    });

    for (const [description, page] of [
      ['a reserved page (0x13)', 0x13],
      ['a page name instead of its identifier', 'kHIDPage_Consumer'],
    ] as const) {
      it(`should reject ${description} as the page without calling WDA`, async function () {
        await assert.rejects(
          driver.mobilePerformIoHidEvent(page as any, VOLUME_UP_USAGE, 0.005),
          errors.InvalidArgumentError,
        );
        sinon.assert.notCalled(proxyStub);
      });
    }

    for (const [description, usage] of [
      ['a usage that no usage table defines', 0x10000],
      ['a usage name instead of its identifier', 'kHIDUsage_Csmr_VolumeIncrement'],
    ] as const) {
      it(`should reject ${description} as the usage without calling WDA`, async function () {
        await assert.rejects(
          driver.mobilePerformIoHidEvent(CONSUMER_PAGE, usage as any, 0.005),
          errors.InvalidArgumentError,
        );
        sinon.assert.notCalled(proxyStub);
      });
    }

    it('should reject a duration that is not a number without calling WDA', async function () {
      await assert.rejects(
        driver.mobilePerformIoHidEvent(CONSUMER_PAGE, VOLUME_UP_USAGE, 'long'),
        errors.InvalidArgumentError,
      );
      sinon.assert.notCalled(proxyStub);
    });

    it('should propagate the WDA error', async function () {
      const failure = new errors.UnknownError('Cannot perform the IO HID event');
      proxyStub.rejects(failure);

      await assert.rejects(
        driver.mobilePerformIoHidEvent(CONSUMER_PAGE, VOLUME_UP_USAGE, 0.005),
        (err) => err === failure,
      );
    });
  });

  describe('mobilePerformIndigoHidEvent', function () {
    let hidIndigoService: {pressButton: sinon.SinonStub; close: sinon.SinonStub};
    let startHidIndigoService: sinon.SinonStub;
    let requireTunnelService: sinon.SinonStub;

    beforeEach(function () {
      // isRealDevice() recognizes a real device by its devicectl property
      driver._device = {udid: REAL_DEVICE_UDID, devicectl: {}} as any;
      hidIndigoService = {
        pressButton: sandbox.stub().resolves(),
        close: sandbox.stub().resolves(),
      };
      startHidIndigoService = sandbox.stub().resolves(hidIndigoService);
      requireTunnelService = sandbox
        .stub()
        .callsFake(
          async (_feature: string, operation: (services: any) => Promise<any>) =>
            await operation({startHidIndigoService}),
        );
      sandbox.stub(driver, 'remoteXPCFacade').get(() => ({requireTunnelService}));
    });

    it('should reject on a simulator without opening the HID Indigo service', async function () {
      driver._device = {udid: SIMULATOR_UDID} as any;

      await assert.rejects(driver.execute('mobile: performIndigoHidEvent', {name: 'home'}), /real device/);
      sinon.assert.notCalled(requireTunnelService);
    });

    it('should press a named button with the default options and close the service', async function () {
      await driver.execute('mobile: performIndigoHidEvent', {name: 'volume-up'});

      sinon.assert.calledOnceWithExactly(requireTunnelService, 'HID Indigo', sinon.match.func);
      sinon.assert.calledOnceWithExactly(startHidIndigoService, REAL_DEVICE_UDID);
      sinon.assert.calledOnceWithExactly(hidIndigoService.pressButton, 'volume-up', {
        holdSeconds: undefined,
        pressCount: undefined,
      });
      sinon.assert.calledOnce(hidIndigoService.close);
      sinon.assert.callOrder(hidIndigoService.pressButton, hidIndigoService.close);
    });

    it('should press a button by page and usage with the given duration and press count', async function () {
      await driver.execute('mobile: performIndigoHidEvent', {
        page: CONSUMER_PAGE,
        usage: VOLUME_UP_USAGE,
        durationSeconds: 0.25,
        pressCount: 3,
      });

      sinon.assert.calledOnceWithExactly(hidIndigoService.pressButton, CONSUMER_PAGE, VOLUME_UP_USAGE, {
        holdSeconds: 0.25,
        pressCount: 3,
      });
      sinon.assert.calledOnce(hidIndigoService.close);
    });

    it('should prefer the name over the page and usage', async function () {
      await driver.mobilePerformIndigoHidEvent('lock', CONSUMER_PAGE, VOLUME_UP_USAGE);

      sinon.assert.calledOnceWithExactly(hidIndigoService.pressButton, 'lock', {
        holdSeconds: undefined,
        pressCount: undefined,
      });
    });

    it('should parse the duration and the press count given as strings', async function () {
      await driver.mobilePerformIndigoHidEvent('home', undefined, undefined, '1.5', '10');

      sinon.assert.calledOnceWithExactly(hidIndigoService.pressButton, 'home', {holdSeconds: 1.5, pressCount: 10});
    });

    it('should accept a page and a usage that the usage tables do not define', async function () {
      await driver.mobilePerformIndigoHidEvent(undefined, 0xff61, 0xffff);

      sinon.assert.calledOnceWithExactly(hidIndigoService.pressButton, 0xff61, 0xffff, {
        holdSeconds: undefined,
        pressCount: undefined,
      });
    });

    for (const [description, args] of [
      ['none of them is given', {}],
      ['only a page is given', {page: CONSUMER_PAGE}],
      ['only a usage is given', {usage: VOLUME_UP_USAGE}],
    ] as const) {
      it(`should require a name or both a page and a usage when ${description}`, async function () {
        await assert.rejects(driver.execute('mobile: performIndigoHidEvent', args), errors.InvalidArgumentError);
        sinon.assert.notCalled(requireTunnelService);
      });
    }

    it('should reject a duration that is not a number without opening the HID Indigo service', async function () {
      await assert.rejects(
        driver.execute('mobile: performIndigoHidEvent', {name: 'home', durationSeconds: 'long'}),
        errors.InvalidArgumentError,
      );
      sinon.assert.notCalled(requireTunnelService);
    });

    it('should reject a press count that is not a number without opening the HID Indigo service', async function () {
      await assert.rejects(
        driver.execute('mobile: performIndigoHidEvent', {
          page: CONSUMER_PAGE,
          usage: VOLUME_UP_USAGE,
          pressCount: 'twice',
        }),
        errors.InvalidArgumentError,
      );
      sinon.assert.notCalled(requireTunnelService);
    });

    it('should close the service and propagate the error when the press fails', async function () {
      const failure = new Error('HID Indigo request failed');
      hidIndigoService.pressButton.rejects(failure);

      await assert.rejects(driver.mobilePerformIndigoHidEvent('home'), (err) => err === failure);
      sinon.assert.calledOnce(hidIndigoService.close);
    });
  });
});
