import assert from 'node:assert/strict';
import {describe, it, afterEach, beforeEach} from 'node:test';

import {errors} from 'appium/driver.js';
import {ConditionUnmetError} from 'asyncbox';
import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('general commands', function () {
  const driver = new XCUITestDriver({} as any);
  const proxySpy = sinon.stub(driver, 'proxyCommand');
  afterEach(function () {
    proxySpy.reset();
  });

  describe('findNativeElementOrElements', function () {
    /**
     *
     * @param {string} strategy
     * @param {string} selector
     * @param {string} modSelector
     * @param {string|null} modStrategy
     * @param {boolean} mult
     */
    async function verifyFind(
      strategy: string,
      selector: string,
      modSelector: string,
      modStrategy: string | null = null,
      mult = false,
    ) {
      try {
        await driver.findNativeElementOrElements(strategy, selector, mult);
      } catch {}
      assert.strictEqual(
        proxySpy.calledOnceWith(`/element${mult ? 's' : ''}`, 'POST', {
          using: modStrategy || strategy,
          value: modSelector,
        }),
        true,
      );
      proxySpy.reset();
    }

    it('should convert class names from UIA to XCUI', async function () {
      await verifyFind('class name', 'UIAButton', 'XCUIElementTypeButton');
      await verifyFind('class name', 'UIAMapView', 'XCUIElementTypeMap');
      await verifyFind('class name', 'UIAScrollView', 'XCUIElementTypeScrollView');
      await verifyFind('class name', 'UIACollectionView', 'XCUIElementTypeCollectionView');
      await verifyFind('class name', 'UIATextView', 'XCUIElementTypeTextView');
      await verifyFind('class name', 'UIAWebView', 'XCUIElementTypeWebView');
    });

    it('should convert xpaths from UIA to XCUI', async function () {
      await verifyFind('xpath', '//UIAButton', '//XCUIElementTypeButton');
      await verifyFind('xpath', '//UIAButton/UIATextField', '//XCUIElementTypeButton/XCUIElementTypeTextField');
      await verifyFind('xpath', 'UIAButton//UIATextField', 'XCUIElementTypeButton//XCUIElementTypeTextField');
      await verifyFind('xpath', '//UIAButton[@name="foo"]', '//XCUIElementTypeButton[@name="foo"]');
      await verifyFind('xpath', '//UIAButton/Weird', '//XCUIElementTypeButton/Weird');
      await verifyFind('xpath', '//UIAMapView/UIAScrollView', '//XCUIElementTypeMap/XCUIElementTypeScrollView');
      await verifyFind(
        'xpath',
        '//UIAMapView/UIAScrollView[@name="UIADummyData"]',
        '//XCUIElementTypeMap/XCUIElementTypeScrollView[@name="UIADummyData"]',
      );
      await verifyFind(
        'xpath',
        '//XCUIElementTypeMap[@name="UIADummyData"]',
        '//XCUIElementTypeMap[@name="UIADummyData"]',
      );
    });

    describe('legacy UIA class names in xpath', function () {
      let freshDriver: XCUITestDriver;
      let freshProxy: sinon.SinonStub;
      let warnStub: sinon.SinonStub;

      beforeEach(function () {
        freshDriver = new XCUITestDriver({} as any);
        freshProxy = sinon.stub(freshDriver, 'proxyCommand').resolves({ELEMENT: 'el-1'});
        warnStub = sinon.stub(freshDriver.log, 'warn');
      });

      function legacyUiaWarnings(): string[] {
        return warnStub.args
          .map(([message]) => String(message))
          .filter((message) => message.includes('UIA') && message.includes('XCUIElementType'));
      }

      function sentSelector(callIndex: number): string {
        return freshProxy.getCall(callIndex).args[2].value;
      }

      it('should warn about a UIA xpath only once per session', async function () {
        await freshDriver.findNativeElementOrElements('xpath', '//UIAButton', false);
        await freshDriver.findNativeElementOrElements('xpath', '//UIATableView/UIACell', true);

        assert.equal(legacyUiaWarnings().length, 1);
      });

      it('should warn about a UIA xpath again after the session was deleted', async function () {
        await freshDriver.findNativeElementOrElements('xpath', '//UIAButton', false);
        await freshDriver.deleteSession();
        await freshDriver.findNativeElementOrElements('xpath', '//UIATableView/UIACell', true);

        assert.equal(legacyUiaWarnings().length, 2);
      });

      it('should still rewrite UIA xpaths after the warning was logged', async function () {
        await freshDriver.findNativeElementOrElements('xpath', '//UIAButton', false);
        await freshDriver.findNativeElementOrElements('xpath', '//UIATableView/UIACell', true);

        assert.equal(sentSelector(0), '//XCUIElementTypeButton');
        assert.equal(sentSelector(1), '//XCUIElementTypeTable/XCUIElementTypeCell');
      });

      it('should not warn about an xpath with native XCUIElementType class names only', async function () {
        await freshDriver.findNativeElementOrElements(
          'xpath',
          '//XCUIElementTypeTable/XCUIElementTypeCell[@name="UIADummyData"]',
          false,
        );

        assert.deepEqual(legacyUiaWarnings(), []);
        assert.equal(sentSelector(0), '//XCUIElementTypeTable/XCUIElementTypeCell[@name="UIADummyData"]');
      });
    });

    it('should reject request for first visible child with no context', async function () {
      await assert.rejects(
        driver.findNativeElementOrElements('xpath', '/*[@firstVisible="true"]', false),
        /without a context element/,
      );
    });

    it('should reject request for multiple first visible children', async function () {
      await assert.rejects(
        driver.findNativeElementOrElements('xpath', '/*[@firstVisible="true"]', true),
        /Cannot get multiple/,
      );
    });

    it('should convert magic first visible child xpath to class chain', async function () {
      const variants = ['/*[@firstVisible="true"]', "/*[@firstVisible='true']", "/*[@firstVisible = 'true']"];
      const attribSpy = sinon.stub(driver, 'getAttribute');
      try {
        for (const variant of variants) {
          proxySpy
            .withArgs('/element/ctx/element', 'POST', {using: 'class chain', value: '*[`visible == 1`][1]'})
            .resolves({ELEMENT: 2});
          const el = await driver.findNativeElementOrElements('xpath', variant, false, {
            ELEMENT: 'ctx',
          });
          assert.strictEqual(
            proxySpy.calledOnceWith('/element/ctx/element', 'POST', {
              using: 'class chain',
              value: '*[`visible == 1`][1]',
            }),
            true,
          );
          assert.strictEqual(attribSpy.called, false);
          assert.deepStrictEqual(el, {ELEMENT: 2});
          proxySpy.reset();
        }
      } finally {
        attribSpy.restore();
      }
    });

    it('should throw NoSuchElementError after a single lookup when no child is visible', async function () {
      const attribSpy = sinon.stub(driver, 'getAttribute');
      try {
        proxySpy
          .withArgs('/element/ctx/element', 'POST', {using: 'class chain', value: '*[`visible == 1`][1]'})
          .resolves([]);
        await assert.rejects(
          driver.findNativeElementOrElements('xpath', '/*[@firstVisible="true"]', false, {
            ELEMENT: 'ctx',
          }),
          {name: 'NoSuchElementError'},
        );
        assert.strictEqual(
          proxySpy.calledOnceWith('/element/ctx/element', 'POST', {
            using: 'class chain',
            value: '*[`visible == 1`][1]',
          }),
          true,
        );
        assert.strictEqual(attribSpy.called, false);
      } finally {
        attribSpy.restore();
      }
    });

    it('should convert magic is scrollable xpath to class chain', async function () {
      const multSel =
        '**/*[`type == "XCUIElementTypeScrollView" OR ' +
        'type == "XCUIElementTypeTable" OR ' +
        'type == "XCUIElementTypeCollectionView" OR ' +
        'type == "XCUIElementTypeWebView"`]';
      const singleSel = `${multSel}[1]`;
      await verifyFind('xpath', '//*[@scrollable="true"]', singleSel, 'class chain');
      await verifyFind('xpath', `//*[@scrollable='true']`, singleSel, 'class chain');
      await verifyFind('xpath', `//*[@scrollable = 'true']`, singleSel, 'class chain');
      await verifyFind('xpath', '//*[@scrollable="true"]', multSel, 'class chain', true);
    });
  });

  describe('doNativeFind when the lookup is rejected', function () {
    it('should report an invalid argument instead of no elements', async function () {
      proxySpy.rejects(new errors.InvalidArgumentError('Found 1025 elements'));
      await assert.rejects(driver.doNativeFind('id', 'foo', true), errors.InvalidArgumentError);
      await assert.rejects(driver.doNativeFind('id', 'foo', false), errors.InvalidArgumentError);
    });

    it('should report an invalid selector instead of no elements', async function () {
      proxySpy.rejects(new errors.InvalidSelectorError('Unable to parse'));
      await assert.rejects(driver.doNativeFind('class chain', 'foo[', true), errors.InvalidSelectorError);
      await assert.rejects(driver.doNativeFind('class chain', 'foo[', false), errors.InvalidSelectorError);
    });

    it('should report a stale parent element instead of no elements', async function () {
      proxySpy.rejects(new errors.StaleElementReferenceError());
      await assert.rejects(driver.doNativeFind('id', 'foo', true, 'ctx'), errors.StaleElementReferenceError);
      await assert.rejects(driver.doNativeFind('id', 'foo', false, 'ctx'), errors.StaleElementReferenceError);
    });

    it('should not report a stale element error for a lookup without a parent', async function () {
      proxySpy.rejects(new errors.StaleElementReferenceError());
      assert.deepStrictEqual(await driver.doNativeFind('id', 'foo', true), []);
      await assert.rejects(driver.doNativeFind('id', 'foo', false), errors.NoSuchElementError);
    });

    for (const [name, context] of [
      ['with a parent', 'ctx'],
      ['without a parent', undefined],
    ]) {
      it(`should retry a passing stale element error ${name}`, async function () {
        const element = {ELEMENT: 'found'};
        (driver as any).sessionId = 'session-id';
        driver.implicitWaitMs = 2000;
        try {
          for (const mult of [true, false]) {
            proxySpy.reset();
            proxySpy.onFirstCall().rejects(new errors.StaleElementReferenceError());
            proxySpy.resolves(mult ? [element] : element);
            assert.deepStrictEqual(await driver.doNativeFind('id', 'foo', mult, context), mult ? [element] : element);
            assert.strictEqual(proxySpy.callCount, 2);
          }
        } finally {
          (driver as any).sessionId = null;
          driver.implicitWaitMs = 0;
        }
      });
    }

    it('should treat other rejections as no elements found', async function () {
      proxySpy.rejects(new errors.NoSuchElementError());
      assert.deepStrictEqual(await driver.doNativeFind('id', 'foo', true), []);
      await assert.rejects(driver.doNativeFind('id', 'foo', false), errors.NoSuchElementError);
    });
  });

  describe('doNativeFind when the implicit wait fails', function () {
    let waitStub: sinon.SinonStub;

    beforeEach(function () {
      (driver as any).sessionId = 'session-id';
      waitStub = sinon.stub(driver, 'implicitWaitForCondition');
    });

    afterEach(function () {
      waitStub.restore();
      (driver as any).sessionId = null;
    });

    it('should treat ConditionUnmetError as no elements found', async function () {
      waitStub.rejects(new ConditionUnmetError('custom message'));
      assert.deepStrictEqual(await driver.doNativeFind('id', 'foo', true), []);
      await assert.rejects(driver.doNativeFind('id', 'foo', false), errors.NoSuchElementError);
    });

    it('should treat a legacy message-only error as no elements found', async function () {
      waitStub.rejects(new Error('Condition unmet'));
      assert.deepStrictEqual(await driver.doNativeFind('id', 'foo', true), []);
    });

    it('should rethrow unrelated errors', async function () {
      waitStub.rejects(new Error('boom'));
      await assert.rejects(driver.doNativeFind('id', 'foo', true), /boom/);
    });
  });

  describe('native locator strategies', function () {
    const W3C_ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';
    const wdaElement = (id: string) => ({ELEMENT: id, [W3C_ELEMENT_KEY]: id});
    const button = wdaElement('2C000000-0000-0000-1B03-000000000000');
    const cell = wdaElement('3F000000-0000-0000-1B03-000000000000');

    it('should send an accessibility id starting with UIA to WDA unchanged', async function () {
      proxySpy.resolves(button);

      assert.deepStrictEqual(await driver.findElement('accessibility id', 'UIAlertController'), button);
      assert.deepStrictEqual(proxySpy.args, [
        ['/element', 'POST', {using: 'accessibility id', value: 'UIAlertController'}],
      ]);
    });

    it('should send -ios predicate string as the predicate string strategy of WDA', async function () {
      proxySpy.resolves([button, cell]);

      const els = await driver.findElements('-ios predicate string', "wdName LIKE '* View'");

      assert.deepStrictEqual(els, [button, cell]);
      assert.deepStrictEqual(proxySpy.args, [
        ['/elements', 'POST', {using: 'predicate string', value: "wdName LIKE '* View'"}],
      ]);
    });

    it('should send -ios class chain as the class chain strategy of WDA', async function () {
      proxySpy.resolves([cell]);

      await driver.findElements('-ios class chain', 'XCUIElementTypeWindow/*[-1]');

      assert.deepStrictEqual(proxySpy.args, [
        ['/elements', 'POST', {using: 'class chain', value: 'XCUIElementTypeWindow/*[-1]'}],
      ]);
    });

    it('should send a css selector to WDA as its class chain', async function () {
      proxySpy.resolves([cell]);

      await driver.findElements('css selector', 'window > *:nth-child(-1)');

      assert.deepStrictEqual(proxySpy.args, [
        ['/elements', 'POST', {using: 'class chain', value: '**/XCUIElementTypeWindow/*[-1]'}],
      ]);
    });

    it('should send an XCUI class name ending in View to WDA unchanged', async function () {
      proxySpy.resolves([]);

      await driver.findElements('class name', 'XCUIElementTypeScrollView');

      assert.deepStrictEqual(proxySpy.args, [
        ['/elements', 'POST', {using: 'class name', value: 'XCUIElementTypeScrollView'}],
      ]);
    });

    it('should look up a single element below the given element', async function () {
      proxySpy.resolves(button);

      const el = await driver.findElementFromElement('accessibility id', 'Alert Views', cell.ELEMENT);

      assert.deepStrictEqual(el, button);
      assert.deepStrictEqual(proxySpy.args, [
        [`/element/${cell.ELEMENT}/element`, 'POST', {using: 'accessibility id', value: 'Alert Views'}],
      ]);
    });

    it('should look up multiple elements below the given element', async function () {
      proxySpy.resolves([button]);

      const els = await driver.findElementsFromElement('class name', 'XCUIElementTypeStaticText', cell.ELEMENT);

      assert.deepStrictEqual(els, [button]);
      assert.deepStrictEqual(proxySpy.args, [
        [`/element/${cell.ELEMENT}/elements`, 'POST', {using: 'class name', value: 'XCUIElementTypeStaticText'}],
      ]);
    });

    it('should throw NoSuchElementError if WDA finds no element below the given element', async function () {
      proxySpy.rejects(new errors.NoSuchElementError());

      await assert.rejects(
        driver.findElementFromElement('class name', 'XCUIElementTypeNavigationBar', cell.ELEMENT),
        errors.NoSuchElementError,
      );
      assert.deepStrictEqual(proxySpy.args, [
        [`/element/${cell.ELEMENT}/element`, 'POST', {using: 'class name', value: 'XCUIElementTypeNavigationBar'}],
      ]);
    });

    it('should return no elements if WDA finds none below the given element', async function () {
      proxySpy.resolves([]);

      assert.deepStrictEqual(
        await driver.findElementsFromElement('class name', 'XCUIElementTypeNavigationBar', cell.ELEMENT),
        [],
      );
      assert.deepStrictEqual(proxySpy.args, [
        [`/element/${cell.ELEMENT}/elements`, 'POST', {using: 'class name', value: 'XCUIElementTypeNavigationBar'}],
      ]);
    });

    describe('with a session', function () {
      let waitStub: sinon.SinonStub;

      beforeEach(function () {
        (driver as any).sessionId = 'session-id';
        // Stand-in for the implicit wait of base-driver: retry the condition a few times without timers.
        waitStub = sinon.stub(driver, 'implicitWaitForCondition').callsFake(async (condFn) => {
          for (let attempt = 0; attempt < 3; attempt++) {
            if (await condFn()) {
              return true;
            }
          }
          throw new ConditionUnmetError('Condition unmet');
        });
      });

      afterEach(function () {
        waitStub.restore();
        (driver as any).sessionId = null;
      });

      it('should repeat the lookup while WDA reports no such element', async function () {
        proxySpy.onFirstCall().rejects(new errors.NoSuchElementError());
        proxySpy.onSecondCall().resolves(button);

        assert.deepStrictEqual(await driver.findElement('accessibility id', 'Alert Views'), button);
        assert.strictEqual(proxySpy.callCount, 2);
      });

      it('should repeat the lookup while WDA returns no elements', async function () {
        proxySpy.onFirstCall().resolves([]);
        proxySpy.onSecondCall().resolves([button, cell]);

        assert.deepStrictEqual(await driver.findElements('class name', 'XCUIElementTypeButton'), [button, cell]);
        assert.strictEqual(proxySpy.callCount, 2);
      });
    });
  });
});
