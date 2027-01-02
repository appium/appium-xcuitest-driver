import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('accessibility audit commands', function () {
  let driver: XCUITestDriver;
  let proxyStub: sinon.SinonStub;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    proxyStub = sinon.stub(driver, 'proxyCommand');
  });

  afterEach(function () {
    sinon.restore();
  });

  it('should forward auditTypes to /wda/performAccessibilityAudit', async function () {
    const items = [{auditType: 'XCUIAccessibilityAuditTypeContrast', compactDescription: 'Low contrast'}];
    proxyStub
      .withArgs('/wda/performAccessibilityAudit', 'POST', {auditTypes: ['XCUIAccessibilityAuditTypeContrast']})
      .resolves(items);

    const result = await driver.mobilePerformAccessibilityAudit(['XCUIAccessibilityAuditTypeContrast']);

    assert.deepStrictEqual(result, items);
    assert.strictEqual(proxyStub.calledOnce, true);
  });

  it('should allow omitting auditTypes', async function () {
    proxyStub.withArgs('/wda/performAccessibilityAudit', 'POST', {auditTypes: undefined}).resolves([]);

    const result = await driver.mobilePerformAccessibilityAudit();

    assert.deepStrictEqual(result, []);
    assert.strictEqual(
      proxyStub.calledOnceWithExactly('/wda/performAccessibilityAudit', 'POST', {auditTypes: undefined}),
      true,
    );
  });
});
