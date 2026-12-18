import assert from 'node:assert/strict';
import {describe, it, beforeEach, afterEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('permissions commands', function () {
  describe('mobileResetPermission', function () {
    let driver: XCUITestDriver;
    let proxyStub: sinon.SinonStub;

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      proxyStub = sinon.stub(driver, 'proxyCommand').resolves();
    });

    afterEach(function () {
      sinon.restore();
    });

    it('should send the resource of a service name in any case', async function () {
      await driver.mobileResetPermission('Photos' as any);
      assert.ok(proxyStub.calledOnceWithExactly('/wda/resetAppAuth', 'POST', {resource: 4}));
    });

    it('should send the negative resource of an iOS-specific service name', async function () {
      await driver.mobileResetPermission('bluetooth' as any);
      assert.ok(proxyStub.calledOnceWithExactly('/wda/resetAppAuth', 'POST', {resource: -0x40000000}));
    });

    it('should send an integer resource as is', async function () {
      await driver.mobileResetPermission(12);
      assert.ok(proxyStub.calledOnceWithExactly('/wda/resetAppAuth', 'POST', {resource: 12}));
    });

    it('should reject a number passed as a string instead of sending a service name', async function () {
      await assert.rejects(driver.mobileResetPermission('2' as any), /The 'service' value must be one of/);
      assert.equal(proxyStub.callCount, 0);
    });

    it('should list only the service names when the name is unknown', async function () {
      await assert.rejects(driver.mobileResetPermission('photo' as any), (err: Error) => {
        const names = JSON.parse(err.message.replace(/^.*must be one of /, ''));
        assert.ok(names.includes('photos'));
        assert.ok(names.includes('bluetooth'));
        assert.deepEqual(
          names.filter((name: string) => !/^[a-z]+$/.test(name)),
          [],
        );
        return true;
      });
      assert.equal(proxyStub.callCount, 0);
    });
  });
});
