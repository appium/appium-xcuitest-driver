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

    it('should leave an xpath without UIA steps unchanged if a string in it contains /UIA', async function () {
      await verifyFind(
        'xpath',
        '//XCUIElementTypeCell[@name="Docs/UIApplication"]',
        '//XCUIElementTypeCell[@name="Docs/UIApplication"]',
      );
    });

    it('should not rewrite /UIA inside a double-quoted xpath string', async function () {
      await verifyFind(
        'xpath',
        '//UIACell[@name="Docs/UIApplication"]',
        '//XCUIElementTypeCell[@name="Docs/UIApplication"]',
      );
    });

    it('should not rewrite /UIA inside a single-quoted xpath string', async function () {
      await verifyFind(
        'xpath',
        "//UIATableView/UIACell[@label='Back/UIAlert']",
        "//XCUIElementTypeTable/XCUIElementTypeCell[@label='Back/UIAlert']",
      );
    });

    it('should not rewrite /UIA inside a string compared to a rewritten UIA step', async function () {
      await verifyFind(
        'xpath',
        '//UIATableView[./UIACell="Docs/UIApplication"]',
        '//XCUIElementTypeTable[./XCUIElementTypeCell="Docs/UIApplication"]',
      );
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
