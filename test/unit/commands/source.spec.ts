import assert from 'node:assert/strict';
import {describe, it, afterEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>';
const xmlBody = '<some-xml/>';
const srcTree = `${xmlHeader}${xmlBody}`;

describe('source commands', function () {
  const driver = new XCUITestDriver({} as any);
  const proxyStub = sinon.stub(driver, 'proxyCommand').callsFake(async () => srcTree);

  afterEach(function () {
    proxyStub.resetHistory();
  });

  describe('getPageSource', function () {
    it('should send translated GET request to WDA', async function () {
      await driver.getPageSource();
      assert.strictEqual(proxyStub.calledOnce, true);
      assert.strictEqual(proxyStub.firstCall.args[0], '/source?format=xml&scope=AppiumAUT');
      assert.strictEqual(proxyStub.firstCall.args[1], 'GET');
    });

    it('should send translated GET request with null excludedAttributes to WDA', async function () {
      await driver.updateSettings({pageSourceExcludedAttributes: null});
      await driver.getPageSource();
      assert.strictEqual(proxyStub.calledOnce, true);
      assert.strictEqual(proxyStub.firstCall.args[0], '/source?format=xml&scope=AppiumAUT');
      assert.strictEqual(proxyStub.firstCall.args[1], 'GET');
    });

    it('should send translated GET request with empty excludedAttributes to WDA', async function () {
      await driver.updateSettings({pageSourceExcludedAttributes: ''});
      await driver.getPageSource();
      assert.strictEqual(proxyStub.calledOnce, true);
      assert.strictEqual(proxyStub.firstCall.args[0], '/source?format=xml&scope=AppiumAUT');
      assert.strictEqual(proxyStub.firstCall.args[1], 'GET');
    });

    it('should send translated GET request with single excludedAttributes to WDA', async function () {
      await driver.updateSettings({pageSourceExcludedAttributes: 'visible'});
      await driver.getPageSource();
      assert.strictEqual(proxyStub.calledOnce, true);
      assert.strictEqual(proxyStub.firstCall.args[0], '/source?format=xml&scope=AppiumAUT&excluded_attributes=visible');
      assert.strictEqual(proxyStub.firstCall.args[1], 'GET');
    });

    it('should send translated GET request with multiple excludedAttributes to WDA', async function () {
      await driver.updateSettings({pageSourceExcludedAttributes: 'visible,accessible'});
      await driver.getPageSource();
      assert.strictEqual(proxyStub.calledOnce, true);
      assert.strictEqual(
        proxyStub.firstCall.args[0],
        '/source?format=xml&scope=AppiumAUT&excluded_attributes=visible%2Caccessible',
      );
      assert.strictEqual(proxyStub.firstCall.args[1], 'GET');
    });

    it('should request the JSON source and convert it to XML when useJSONSource is enabled', async function () {
      const jsonTree = {
        isEnabled: '1',
        isVisible: '1',
        isAccessible: '1',
        isFocused: '0',
        rect: {x: 0, y: 0, width: 375, height: 667},
        value: null,
        label: 'UICatalog',
        type: 'Application',
        name: 'UICatalog',
        children: [],
      };
      proxyStub.callsFake(async () => jsonTree);
      await driver.updateSettings({useJSONSource: true, pageSourceExcludedAttributes: null});
      proxyStub.resetHistory();
      try {
        const src = await driver.getPageSource();
        assert.strictEqual(proxyStub.calledOnce, true);
        assert.strictEqual(proxyStub.firstCall.args[0], '/source?format=json&scope=AppiumAUT');
        assert.strictEqual(proxyStub.firstCall.args[1], 'GET');
        assert.ok(src.includes('<AppiumAUT>'));
        assert.ok(src.includes('<XCUIElementTypeApplication'));
      } finally {
        await driver.updateSettings({useJSONSource: false});
        proxyStub.callsFake(async () => srcTree);
      }
    });
  });
});
