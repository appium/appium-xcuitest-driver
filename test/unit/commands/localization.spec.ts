import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('localization commands', function () {
  let driver: XCUITestDriver;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
  });

  afterEach(function () {
    sinon.restore();
  });

  it('should reject on a real device', async function () {
    sinon.stub(driver, 'isSimulator').returns(false);
    await assert.rejects(driver.mobileConfigureLocalization(), /only be performed on Simulator/);
  });

  it('should forward localization options and set skipSyncUiDialogTranslation without mutating input', async function () {
    const configureLocalization = sinon.stub().resolves(true);
    sinon.stub(driver, 'isSimulator').returns(true);
    sinon.stub(driver, 'device').get(() => ({configureLocalization}));

    const keyboard = {name: 'en_US@sw=QWERTY', layout: 'QWERTY'};
    const language = {name: 'fr', skipSyncUiDialogTranslation: false};
    const locale = {name: 'fr_FR'};

    const result = await driver.mobileConfigureLocalization(keyboard, language, locale);

    assert.strictEqual(result, true);
    assert.deepStrictEqual(language, {name: 'fr', skipSyncUiDialogTranslation: false});
    assert.strictEqual(configureLocalization.calledOnce, true);
    assert.deepStrictEqual(configureLocalization.firstCall.args[0], {
      keyboard,
      locale,
      language: {name: 'fr', skipSyncUiDialogTranslation: true},
    });
  });

  it('should omit language when not provided', async function () {
    const configureLocalization = sinon.stub().resolves(false);
    sinon.stub(driver, 'isSimulator').returns(true);
    sinon.stub(driver, 'device').get(() => ({configureLocalization}));

    const result = await driver.mobileConfigureLocalization(undefined, undefined, {name: 'en_US'});

    assert.strictEqual(result, false);
    assert.strictEqual(configureLocalization.calledOnce, true);
    assert.deepStrictEqual(configureLocalization.firstCall.args[0], {
      keyboard: undefined,
      locale: {name: 'en_US'},
    });
  });
});
