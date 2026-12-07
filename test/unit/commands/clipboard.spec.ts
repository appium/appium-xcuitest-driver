import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

describe('clipboard commands', function () {
  let driver: XCUITestDriver;
  let proxyStub: sinon.SinonStub;
  let pasteboardService: {
    setText: sinon.SinonStub;
    getText: sinon.SinonStub;
    close: sinon.SinonStub;
  };
  let startPasteboardService: sinon.SinonStub;
  let requireTunnelService: sinon.SinonStub;

  beforeEach(function () {
    driver = new XCUITestDriver({} as any);
    driver._device = {udid: 'udid'} as any;
    proxyStub = sinon.stub(driver, 'proxyCommand').resolves();

    pasteboardService = {
      setText: sinon.stub().resolves(),
      getText: sinon.stub().resolves('aGVsbG8='),
      close: sinon.stub().resolves(),
    };
    startPasteboardService = sinon.stub().resolves(pasteboardService);
    requireTunnelService = sinon
      .stub()
      .callsFake(async (_feature: string, operation: (services: any) => Promise<any>) =>
        operation({startPasteboardService}),
      );
    Object.defineProperty(driver, 'remoteXPCFacade', {
      value: {requireTunnelService},
      configurable: true,
    });
  });

  describe('setClipboard', function () {
    it('should send the content and type to WDA', async function () {
      await driver.setClipboard('aGVsbG8=', 'plaintext');
      assert.strictEqual(
        proxyStub.calledOnceWithExactly('/wda/setPasteboard', 'POST', {content: 'aGVsbG8=', contentType: 'plaintext'}),
        true,
      );
      assert.strictEqual(requireTunnelService.notCalled, true);
    });

    it('should leave the content type to WDA when it is not provided', async function () {
      await driver.setClipboard('aGVsbG8=');
      assert.strictEqual(
        proxyStub.calledOnceWithExactly('/wda/setPasteboard', 'POST', {content: 'aGVsbG8=', contentType: undefined}),
        true,
      );
    });

    it('should reject the xpc mode on a simulator', async function () {
      sinon.stub(driver, 'isRealDevice').returns(false);
      await assert.rejects(
        driver.setClipboard('aGVsbG8=', 'plaintext', 'xpc'),
        /Setting clipboard content can only be performed on a real device/,
      );
      assert.strictEqual(proxyStub.notCalled, true);
      assert.strictEqual(requireTunnelService.notCalled, true);
    });

    it('should set the text via the pasteboard service in xpc mode', async function () {
      sinon.stub(driver, 'isRealDevice').returns(true);
      await driver.setClipboard('aGVsbG8=', 'plaintext', 'xpc');
      assert.strictEqual(startPasteboardService.calledOnceWithExactly('udid'), true);
      assert.strictEqual(pasteboardService.setText.calledOnceWithExactly('aGVsbG8='), true);
      assert.strictEqual(pasteboardService.close.calledOnce, true);
      assert.strictEqual(proxyStub.notCalled, true);
    });
  });

  describe('getClipboard', function () {
    it('should request the content type from WDA and return its response', async function () {
      proxyStub.resolves('aGVsbG8=');
      assert.strictEqual(await driver.getClipboard('url'), 'aGVsbG8=');
      assert.strictEqual(proxyStub.calledOnceWithExactly('/wda/getPasteboard', 'POST', {contentType: 'url'}), true);
    });

    it('should reject the xpc mode on a simulator', async function () {
      sinon.stub(driver, 'isRealDevice').returns(false);
      await assert.rejects(
        driver.getClipboard('plaintext', 'xpc'),
        /Getting clipboard content can only be performed on a real device/,
      );
      assert.strictEqual(proxyStub.notCalled, true);
    });

    describe('xpc mode on a real device', function () {
      beforeEach(function () {
        sinon.stub(driver, 'isRealDevice').returns(true);
      });

      it('should return the text from the pasteboard service', async function () {
        assert.strictEqual(await driver.getClipboard('plaintext', 'xpc'), 'aGVsbG8=');
        assert.strictEqual(pasteboardService.close.calledOnce, true);
        assert.strictEqual(proxyStub.notCalled, true);
      });

      it('should return an empty string if the pasteboard is empty', async function () {
        pasteboardService.getText.resolves(undefined);
        assert.strictEqual(await driver.getClipboard('plaintext', 'xpc'), '');
      });
    });
  });
});
