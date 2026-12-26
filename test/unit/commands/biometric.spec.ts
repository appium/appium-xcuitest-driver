import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('biometric commands', function () {
  let driver: XCUITestDriver;
  let enrollStub: sinon.SinonStub;
  let matchStub: sinon.SinonStub;
  let isEnrolledStub: sinon.SinonStub;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    enrollStub = sinon.stub().resolves();
    matchStub = sinon.stub().resolves();
    isEnrolledStub = sinon.stub().resolves(true);
    driver._device = {
      enrollBiometric: enrollStub,
      sendBiometricMatch: matchStub,
      isBiometricEnrolled: isEnrolledStub,
    } as any;
  });

  describe('real device', function () {
    beforeEach(function () {
      sinon.stub(driver, 'isSimulator').returns(false);
    });

    it('should reject enrollment', async function () {
      await assert.rejects(driver.mobileEnrollBiometric(), /Biometric enrollment can only be performed on Simulator/);
      assert.strictEqual(enrollStub.notCalled, true);
    });

    it('should reject sending a match', async function () {
      await assert.rejects(
        driver.mobileSendBiometricMatch(),
        /Sending biometric match can only be performed on Simulator/,
      );
      assert.strictEqual(matchStub.notCalled, true);
    });

    it('should reject checking enrollment', async function () {
      await assert.rejects(
        driver.mobileIsBiometricEnrolled(),
        /Checking biometric enrollment can only be performed on Simulator/,
      );
      assert.strictEqual(isEnrolledStub.notCalled, true);
    });
  });

  describe('simulator', function () {
    beforeEach(function () {
      sinon.stub(driver, 'isSimulator').returns(true);
    });

    it('should enroll by default', async function () {
      await driver.mobileEnrollBiometric();
      assert.strictEqual(enrollStub.calledOnceWithExactly(true), true);
    });

    it('should pass the isEnabled flag through', async function () {
      await driver.mobileEnrollBiometric(false);
      assert.strictEqual(enrollStub.calledOnceWithExactly(false), true);
    });

    it('should send a touchId match by default', async function () {
      await driver.mobileSendBiometricMatch();
      assert.strictEqual(matchStub.calledOnceWithExactly(true, 'touchId'), true);
    });

    it('should pass match before type to the simulator', async function () {
      await driver.mobileSendBiometricMatch('faceId', false);
      assert.strictEqual(matchStub.calledOnceWithExactly(false, 'faceId'), true);
    });

    it('should return the enrollment state', async function () {
      assert.strictEqual(await driver.mobileIsBiometricEnrolled(), true);
      isEnrolledStub.resolves(false);
      assert.strictEqual(await driver.mobileIsBiometricEnrolled(), false);
    });
  });
});
