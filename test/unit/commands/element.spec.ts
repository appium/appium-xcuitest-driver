import assert from 'node:assert/strict';
import {describe, it, before, afterEach, beforeEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('element commands', function () {
  let sandbox: sinon.SinonSandbox;
  let driver: XCUITestDriver;
  let proxyStub: sinon.SinonStub;

  before(async function () {
    driver = new XCUITestDriver({} as any);
  });

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    proxyStub = sandbox.stub(driver, 'proxyCommand');
  });

  afterEach(function () {
    sandbox.restore();
  });

  describe('setValueImmediate', function () {
    beforeEach(function () {
      sandbox.stub(driver, 'setValue');
    });

    it('should call setValue', async function () {
      await driver.setValueImmediate('hello', '2');
      assert.strictEqual((driver.setValue as any).calledOnceWithExactly('hello', '2'), true);
      assert.strictEqual((driver.setValue as any).returned(undefined), true);
    });
  });

  describe('getAttribute', function () {
    const elementId = 2;
    const attribute = 'enabled';

    afterEach(function () {
      assert.strictEqual(proxyStub.calledOnce, true);
    });

    it('should properly parse boolean true attribute presented as integer', async function () {
      proxyStub.resolves(1);
      assert.strictEqual(await driver.getAttribute(attribute, elementId as any), 'true');
    });

    it('should properly parse boolean false attribute presented as integer', async function () {
      proxyStub.resolves(0);
      assert.strictEqual(await driver.getAttribute(attribute, elementId as any), 'false');
    });

    it('should properly parse integer attribute presented as string', async function () {
      proxyStub.resolves('0');
      assert.strictEqual(await driver.getAttribute(attribute, elementId as any), '0');
    });

    it('should properly parse boolean attribute presented as bool', async function () {
      proxyStub.resolves(false);
      assert.strictEqual(await driver.getAttribute(attribute, elementId as any), 'false');
    });

    it('should properly parse null attribute', async function () {
      proxyStub.resolves(null);
      assert.strictEqual(await driver.getAttribute(attribute, elementId as any), null);
    });

    it('should properly parse string attribute', async function () {
      proxyStub.resolves('value');
      assert.strictEqual(await driver.getAttribute(attribute, elementId as any), 'value');
    });
  });

  describe('getProperty', function () {
    const elementId = 2;
    const property = 'enabled';

    afterEach(function () {
      assert.strictEqual(proxyStub.calledOnce, true);
    });

    it('should handle native value property requests through the attribute fallback', async function () {
      proxyStub.resolves('bunchoftext');
      assert.strictEqual(await driver.getProperty('value', 'element-id'), 'bunchoftext');
      assert.ok(proxyStub.calledOnceWithExactly('/element/element-id/attribute/value', 'GET'));
      assert.strictEqual(
        driver.proxyRouteIsAvoided('session-id', 'GET', '/session/session-id/element/element-id/property/value'),
        true,
      );
    });

    it('should properly parse boolean true attribute presented as integer', async function () {
      proxyStub.resolves(1);
      assert.strictEqual(await driver.getProperty(property, elementId as any), 'true');
    });

    it('should properly parse boolean false attribute presented as integer', async function () {
      proxyStub.resolves(0);
      assert.strictEqual(await driver.getProperty(property, elementId as any), 'false');
    });

    it('should properly parse integer attribute presented as string', async function () {
      proxyStub.resolves('0');
      assert.strictEqual(await driver.getProperty(property, elementId as any), '0');
    });

    it('should properly parse boolean attribute presented as bool', async function () {
      proxyStub.resolves(false);
      assert.strictEqual(await driver.getProperty(property, elementId as any), 'false');
    });

    it('should properly parse null attribute', async function () {
      proxyStub.resolves(null);
      assert.strictEqual(await driver.getProperty(property, elementId as any), null);
    });

    it('should properly parse string attribute', async function () {
      proxyStub.resolves('value');
      assert.strictEqual(await driver.getProperty(property, elementId as any), 'value');
    });
  });

  describe('getAttribute - special contentSize', function () {
    it('should call the internal method instead of WDA', async function () {
      const getContentSizeStub = sandbox.stub(driver, 'getContentSize');
      getContentSizeStub.resolves('foo');
      assert.strictEqual(await driver.getAttribute('contentSize', 2 as any), 'foo');
      assert.strictEqual(proxyStub.called, false);
      assert.strictEqual(getContentSizeStub.calledOnce, true);
    });
  });

  describe('getContentSize', function () {
    const el = {ELEMENT: '1234'};
    /** @type {sinon.SinonStubbedMember<XCUITestDriver['getAttribute']>} */
    let getAttrStub: sinon.SinonStub;
    /** @type {sinon.SinonStubbedMember<XCUITestDriver['getElementRect']>} */
    let getRectStub: sinon.SinonStub;
    /** @type {sinon.SinonStubbedMember<XCUITestDriver['findElOrEls']>} */
    let findElStub: sinon.SinonStub;
    /** @type {sinon.SinonStubbedMember<XCUITestDriver['getSize']>} */
    let getSizeStub: sinon.SinonStub;
    /** @type {sinon.SinonStubbedMember<XCUITestDriver['getLocationInView']>} */
    let getLocationStub: sinon.SinonStub;

    beforeEach(function () {
      getAttrStub = sandbox.stub(driver, 'getAttribute');
      getRectStub = sandbox.stub(driver, 'getElementRect');
      findElStub = sandbox.stub(driver, 'findElOrEls');
      getSizeStub = sandbox.stub(driver, 'getSize');
      getLocationStub = sandbox.stub(driver, 'getLocationInView');
    });

    describe('web context', function () {
      let oldContext: string;

      beforeEach(function () {
        oldContext = driver.curContext as string;
        driver.curContext = 'WEBVIEW';
      });
      afterEach(function () {
        driver.curContext = oldContext;
      });
      it('should throw when in a web context', async function () {
        await assert.rejects(driver.getContentSize(el as any), /not yet implemented/);
      });
    });

    it('should throw if trying to get contentSize of something other than table or collection', async function () {
      getAttrStub.resolves('XCUIElementTypeStatusBar');
      await assert.rejects(driver.getContentSize(el as any), /Can't get content size for type/);
    });

    it('should simply get the rect if just one child', async function () {
      getAttrStub.resolves('XCUIElementTypeTable');
      findElStub.resolves([{ELEMENT: 'foo'}]);
      getRectStub.resolves({x: 0, y: 0, height: 100, width: 200});
      getSizeStub.resolves({height: 100, width: 200});
      getLocationStub.resolves({x: 0, y: 0});
      const contentSizeObj = JSON.parse(await driver.getContentSize(el as any));
      assert.deepStrictEqual(contentSizeObj, {
        width: 200,
        height: 100,
        top: 0,
        left: 0,
        scrollableOffset: 100,
      });
      assert.strictEqual(getRectStub.calledOnce, true);
    });

    it('should get simple difference in element positions of a table', async function () {
      const el1 = {ELEMENT: 1};
      const el2 = {ELEMENT: 2};
      getAttrStub.resolves('XCUIElementTypeTable');
      findElStub.resolves([el1, el2]);
      getRectStub.withArgs(el1).resolves({x: 0, y: 10, width: 50, height: 60});
      getRectStub.withArgs(el2).resolves({x: 10, y: 80, width: 60, height: 100});
      getSizeStub.resolves({height: 100, width: 200});
      getLocationStub.resolves({x: 0, y: 0});
      const contentSizeObj = JSON.parse(await driver.getContentSize(el as any));
      assert.deepStrictEqual(contentSizeObj, {
        width: 200,
        height: 100,
        top: 0,
        left: 0,
        scrollableOffset: 170,
      });
      assert.strictEqual(getRectStub.calledTwice, true);
    });

    it('should be sensitive to row items in the case of a collection view', async function () {
      // set up a collection view with 3 rows of 2 elements.
      // give the last row just one element
      const fixtures = [
        {id: 1, x: 0, y: 0, height: 50, width: 50},
        {id: 2, x: 50, y: 0, height: 50, width: 50},
        {id: 3, x: 0, y: 60, height: 50, width: 50},
        {id: 4, x: 50, y: 60, height: 50, width: 50},
        {id: 5, x: 0, y: 120, height: 50, width: 50},
      ];
      const scrollableOffset = 170; // 3 rows plus space between two
      getAttrStub.resolves('XCUIElementTypeCollectionView');
      findElStub.resolves(fixtures.map((el) => ({ELEMENT: el.id})));
      for (const item of fixtures) {
        getRectStub.withArgs({ELEMENT: item.id}).resolves(item);
      }
      getSizeStub.resolves({height: 100, width: 200});
      getLocationStub.resolves({x: 0, y: 0});
      const contentSizeObj = JSON.parse(await driver.getContentSize(el as any));
      assert.deepStrictEqual(contentSizeObj, {
        width: 200,
        height: 100,
        top: 0,
        left: 0,
        scrollableOffset,
      });
      assert.strictEqual(getRectStub.calledThrice, true);
    });
  });

  describe('setValue', function () {
    describe('Native contest', function () {
      const elementId = 2;
      const expectedEndpoint = `/element/${elementId}/value`;
      const expectedMethod = 'POST';

      describe('success', function () {
        it('should proxy string as array of characters', async function () {
          await driver.setValue('hello\uE006', elementId as any);
          assert.strictEqual(
            proxyStub.calledOnceWithExactly(expectedEndpoint, expectedMethod, {
              value: ['h', 'e', 'l', 'l', 'o', '\n'],
            }),
            true,
          );
        });
        it('should proxy string with smileys as array of characters', async function () {
          await driver.setValue('hello😀😎', elementId as any);
          assert.strictEqual(
            proxyStub.calledOnceWithExactly(expectedEndpoint, expectedMethod, {
              value: ['h', 'e', 'l', 'l', 'o', '😀', '😎'],
            }),
            true,
          );
        });
        it('should proxy number as array of characters', async function () {
          await driver.setValue(1234.56, elementId as any);
          assert.strictEqual(
            proxyStub.calledOnceWithExactly(expectedEndpoint, expectedMethod, {
              value: ['1', '2', '3', '4', '.', '5', '6'],
            }),
            true,
          );
        });
        it('should proxy string array as array of characters', async function () {
          await driver.setValue(['hel', 'lo'], elementId as any);
          assert.strictEqual(
            proxyStub.calledOnceWithExactly(expectedEndpoint, expectedMethod, {
              value: ['h', 'e', 'l', 'l', 'o'],
            }),
            true,
          );
        });
        it('should proxy integer array as array of characters', async function () {
          await driver.setValue([1234] as any, elementId as any);
          assert.strictEqual(
            proxyStub.calledOnceWithExactly(expectedEndpoint, expectedMethod, {
              value: ['1', '2', '3', '4'],
            }),
            true,
          );
        });
      });

      describe('failure', function () {
        it('should throw invalid argument exception for null', async function () {
          await assert.rejects(driver.setValue(null as any, elementId as any), /supported/);
        });
        it('should throw invalid argument exception for object', async function () {
          await assert.rejects(driver.setValue({hi: 'there'} as any, elementId as any), /supported/);
        });
      });
    });

    describe('Web contest', function () {
      const elementId = 2;
      let clickStub: sinon.SinonStub;
      let sendKeysStub: sinon.SinonStub;

      beforeEach(function () {
        driver.curContext = 'fake web context';
        clickStub = sandbox.stub();
        sendKeysStub = sandbox.stub();
        sandbox.stub(driver, '_webExecutionBackend').get(() => ({click: clickStub, sendKeys: sendKeysStub}));
      });

      afterEach(function () {
        sandbox.restore();
      });

      it('clicks the element for focus, then sends the raw value through the backend', async function () {
        await driver.setValue('hello😀', elementId as any);
        assert.strictEqual(clickStub.calledOnceWithExactly(elementId), true);
        assert.strictEqual(sendKeysStub.calledOnceWithExactly(elementId, 'hello😀'), true);
      });
    });
  });

  describe('getLocation for web elements', function () {
    let driver: XCUITestDriver;

    const webEl = {ELEMENT: '5000', 'element-6066-11e4-a52e-4f735466cecf': '5000'};
    const fixtureXOffset = 100;
    const fixtureYOffset = 200;

    let executeStub: sinon.SinonStub;
    let getRectStub: sinon.SinonStub;

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      driver.curContext = 'fake web context';
      executeStub = sandbox.stub(driver, 'execute').resolves([fixtureXOffset, fixtureYOffset]);
      getRectStub = sandbox.stub();
      sandbox.stub(driver, '_webExecutionBackend').get(() => ({getRect: getRectStub}));
      getRectStub.resolves({x: 0, y: 0, width: 0, height: 0});
    });

    afterEach(function () {
      sandbox.restore();
    });

    it('should get location relative to scroll by default', async function () {
      const loc = await driver.getLocation(webEl);
      assert.strictEqual(executeStub.calledOnce, false);
      assert.strictEqual(getRectStub.calledOnceWithExactly('5000'), true);
      assert.strictEqual(loc.x, 0);
      assert.strictEqual(loc.y, 0);
    });

    it('should get location relative to document with absoluteWebLocations cap', async function () {
      driver.opts.absoluteWebLocations = true;
      const loc = await driver.getLocation(webEl);
      assert.strictEqual(executeStub.calledOnce, true);
      assert.strictEqual(getRectStub.calledOnceWithExactly('5000'), true);
      assert.strictEqual(loc.x, fixtureXOffset);
      assert.strictEqual(loc.y, fixtureYOffset);
    });
  });

  describe('getElementRect', function () {
    let driver: XCUITestDriver;
    let getNativeRectStub: sinon.SinonStub;
    let getRectStub: sinon.SinonStub;
    let isWebContextStub: sinon.SinonStub;
    const elem = {ELEMENT: '5000'};

    beforeEach(function () {
      driver = new XCUITestDriver({} as any);
      getNativeRectStub = sandbox.stub(driver, 'getNativeRect').resolves({x: 0, y: 50, width: 100, height: 200});
      getRectStub = sandbox.stub().resolves({x: 0, y: 50, width: 100, height: 200});
      sandbox.stub(driver, '_webExecutionBackend').get(() => ({getRect: getRectStub}));
    });

    afterEach(function () {
      sandbox.restore();
    });

    it('should get element rect in native context', async function () {
      isWebContextStub = sandbox.stub(driver, 'isWebContext').returns(false);

      const rect = await driver.getElementRect(elem as any);

      assert.strictEqual(isWebContextStub.calledOnce, true);
      assert.strictEqual(getNativeRectStub.calledOnce, true);
      assert.strictEqual(getRectStub.called, false);
      assert.strictEqual(rect.x, 0);
      assert.strictEqual(rect.y, 50);
      assert.strictEqual(rect.width, 100);
      assert.strictEqual(rect.height, 200);
    });

    it('should get element rect in Web context', async function () {
      isWebContextStub = sandbox.stub(driver, 'isWebContext').returns(true);

      const rect = await driver.getElementRect(elem as any);

      assert.strictEqual(isWebContextStub.calledOnce, true);
      assert.strictEqual(getNativeRectStub.calledOnce, false);
      assert.strictEqual(getRectStub.calledOnceWithExactly('5000'), true);
      assert.strictEqual(rect.x, 0);
      assert.strictEqual(rect.y, 50);
      assert.strictEqual(rect.width, 100);
      assert.strictEqual(rect.height, 200);
    });
  });

  describe('element getters', function () {
    // WDA element ids are UUIDs; clients send them wrapped in a W3C element reference
    const buttonsLabelId = '0B000000-0000-0000-6E0B-000000000000';
    const imageViewLabelId = '0D000000-0000-0000-6E0B-000000000000';
    const buttonsLabel = {'element-6066-11e4-a52e-4f735466cecf': buttonsLabelId};
    const webElementId = '5000';
    const webElement = {'element-6066-11e4-a52e-4f735466cecf': webElementId};
    let webContextStub: sinon.SinonStub;
    let webBackend: {
      getText: sinon.SinonStub;
      getTagName: sinon.SinonStub;
      isDisplayed: sinon.SinonStub;
      getRect: sinon.SinonStub;
    };

    beforeEach(function () {
      webContextStub = sandbox.stub(driver, 'isWebContext').returns(false);
      webBackend = {
        getText: sandbox.stub().resolves('Guinea Pig'),
        getTagName: sandbox.stub().resolves('h1'),
        isDisplayed: sandbox.stub().resolves(true),
        getRect: sandbox.stub().resolves({x: 8, y: 21, width: 359, height: 37}),
      };
      sandbox.stub(driver, '_webExecutionBackend').get(() => webBackend);
    });

    function useWebContext(): void {
      webContextStub.returns(true);
    }

    describe('getText', function () {
      it('should get the text of a native element from WDA', async function () {
        proxyStub.resolves('Buttons');

        assert.strictEqual(await driver.getText(buttonsLabel), 'Buttons');
        sinon.assert.calledOnceWithExactly(proxyStub, `/element/${buttonsLabelId}/text`, 'GET');
        sinon.assert.notCalled(webBackend.getText);
      });

      it('should not mix up the texts of two native elements', async function () {
        proxyStub.withArgs(`/element/${buttonsLabelId}/text`, 'GET').resolves('Buttons');
        proxyStub.withArgs(`/element/${imageViewLabelId}/text`, 'GET').resolves('Image View');

        assert.strictEqual(await driver.getText(buttonsLabelId), 'Buttons');
        assert.strictEqual(await driver.getText(imageViewLabelId), 'Image View');
      });

      it('should get the text of a web element from the web backend', async function () {
        useWebContext();

        assert.strictEqual(await driver.getText(webElement), 'Guinea Pig');
        sinon.assert.calledOnceWithExactly(webBackend.getText, webElementId);
        sinon.assert.notCalled(proxyStub);
      });
    });

    describe('getName', function () {
      it('should get the element type of a native element from WDA', async function () {
        proxyStub.resolves('XCUIElementTypeStaticText');

        assert.strictEqual(await driver.getName(buttonsLabel), 'XCUIElementTypeStaticText');
        sinon.assert.calledOnceWithExactly(proxyStub, `/element/${buttonsLabelId}/name`, 'GET');
        sinon.assert.notCalled(webBackend.getTagName);
      });

      it('should get the tag name of a web element from the web backend', async function () {
        useWebContext();

        assert.strictEqual(await driver.getName(webElement), 'h1');
        sinon.assert.calledOnceWithExactly(webBackend.getTagName, webElementId);
        sinon.assert.notCalled(proxyStub);
      });
    });

    describe('elementDisplayed', function () {
      for (const displayed of [true, false]) {
        it(`should return ${displayed} when WDA reports a native element as ${displayed ? '' : 'not '}displayed`, async function () {
          proxyStub.resolves(displayed);

          assert.strictEqual(await driver.elementDisplayed(buttonsLabel), displayed);
          sinon.assert.calledOnceWithExactly(proxyStub, `/element/${buttonsLabelId}/displayed`, 'GET');
          sinon.assert.notCalled(webBackend.isDisplayed);
        });
      }

      it('should get the visibility of a web element from the web backend', async function () {
        useWebContext();
        webBackend.isDisplayed.resolves(false);

        assert.strictEqual(await driver.elementDisplayed(webElement), false);
        sinon.assert.calledOnceWithExactly(webBackend.isDisplayed, webElementId);
        sinon.assert.notCalled(proxyStub);
      });
    });

    describe('getLocation', function () {
      it('should return only the origin of the WDA rect', async function () {
        proxyStub.resolves({x: 20, y: 143, width: 335, height: 44});

        assert.deepStrictEqual(await driver.getLocation(buttonsLabel), {x: 20, y: 143});
        sinon.assert.calledOnceWithExactly(proxyStub, `/element/${buttonsLabelId}/rect`, 'GET');
        sinon.assert.notCalled(webBackend.getRect);
      });

      it('should not mix up the locations of two native elements', async function () {
        proxyStub.withArgs(`/element/${buttonsLabelId}/rect`, 'GET').resolves({x: 20, y: 143, width: 335, height: 44});
        proxyStub
          .withArgs(`/element/${imageViewLabelId}/rect`, 'GET')
          .resolves({x: 20, y: 407, width: 335, height: 44});

        assert.deepStrictEqual(await driver.getLocation(buttonsLabelId), {x: 20, y: 143});
        assert.deepStrictEqual(await driver.getLocation(imageViewLabelId), {x: 20, y: 407});
      });
    });

    describe('getLocationInView', function () {
      it('should return the location of a native element', async function () {
        proxyStub.resolves({x: 20, y: 143, width: 335, height: 44});

        assert.deepStrictEqual(await driver.getLocationInView(buttonsLabel), {x: 20, y: 143});
        sinon.assert.calledOnceWithExactly(proxyStub, `/element/${buttonsLabelId}/rect`, 'GET');
        sinon.assert.notCalled(webBackend.getRect);
      });

      it('should return the location of a web element', async function () {
        useWebContext();

        assert.deepStrictEqual(await driver.getLocationInView(webElement), {x: 8, y: 21});
        sinon.assert.calledOnceWithExactly(webBackend.getRect, webElementId);
        sinon.assert.notCalled(proxyStub);
      });
    });

    describe('getSize', function () {
      it('should return only the size of the WDA rect of a native element', async function () {
        proxyStub.resolves({x: 20, y: 143, width: 335, height: 44});

        assert.deepStrictEqual(await driver.getSize(buttonsLabel), {width: 335, height: 44});
        sinon.assert.calledOnceWithExactly(proxyStub, `/element/${buttonsLabelId}/rect`, 'GET');
        sinon.assert.notCalled(webBackend.getRect);
      });

      it('should return only the size of the rect of a web element', async function () {
        useWebContext();

        assert.deepStrictEqual(await driver.getSize(webElement), {width: 359, height: 37});
        sinon.assert.calledOnceWithExactly(webBackend.getRect, webElementId);
        sinon.assert.notCalled(proxyStub);
      });
    });
  });
});
