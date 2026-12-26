import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {XCUITestDriver} from '../../../lib/driver.js';

const TEXT = 'hello';
const TEXT_B64 = 'aGVsbG8=';
const URL_STRING = 'https://appium.io/';
const URL_B64 = Buffer.from(URL_STRING).toString('base64');

describe('clipboard commands', function () {
  let driver: XCUITestDriver;
  let proxyStub: sinon.SinonStub;
  let pasteboardService: {
    setText: sinon.SinonStub;
    getText: sinon.SinonStub;
    setUrl: sinon.SinonStub;
    getUrl: sinon.SinonStub;
    setImage: sinon.SinonStub;
    getImage: sinon.SinonStub;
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
      getText: sinon.stub().resolves(TEXT),
      setUrl: sinon.stub().resolves(),
      getUrl: sinon.stub().resolves(new URL(URL_STRING)),
      setImage: sinon.stub().resolves(),
      getImage: sinon.stub().resolves(Buffer.from(TEXT)),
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
      await driver.setClipboard(TEXT_B64, 'plaintext');
      assert.strictEqual(
        proxyStub.calledOnceWithExactly('/wda/setPasteboard', 'POST', {content: TEXT_B64, contentType: 'plaintext'}),
        true,
      );
      assert.strictEqual(requireTunnelService.notCalled, true);
    });

    it('should leave the content type to WDA when it is not provided', async function () {
      await driver.setClipboard(TEXT_B64);
      assert.strictEqual(
        proxyStub.calledOnceWithExactly('/wda/setPasteboard', 'POST', {content: TEXT_B64, contentType: undefined}),
        true,
      );
    });

    it('should reject the xpc mode on a simulator', async function () {
      sinon.stub(driver, 'isRealDevice').returns(false);
      await assert.rejects(
        driver.setClipboard(TEXT_B64, 'plaintext', 'xpc'),
        /Setting clipboard content can only be performed on a real device/,
      );
      assert.strictEqual(proxyStub.notCalled, true);
      assert.strictEqual(requireTunnelService.notCalled, true);
    });

    describe('xpc mode on a real device', function () {
      beforeEach(function () {
        sinon.stub(driver, 'isRealDevice').returns(true);
      });

      it('should decode the base64 content before setting the text', async function () {
        await driver.setClipboard(TEXT_B64, 'plaintext', 'xpc');
        assert.strictEqual(startPasteboardService.calledOnceWithExactly('udid'), true);
        assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(TEXT), true);
        assert.strictEqual(pasteboardService.close.calledOnce, true);
        assert.strictEqual(proxyStub.notCalled, true);
      });

      it('should decode non-ASCII text as UTF-8', async function () {
        const text = 'h\u00e9llo \u2713';
        await driver.setClipboard(Buffer.from(text, 'utf8').toString('base64'), 'plaintext', 'xpc');
        assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(text), true);
      });

      it('should set text when the content type is not provided', async function () {
        await driver.setClipboard(TEXT_B64, undefined, 'xpc');
        assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(TEXT), true);
      });

      it('should decode the base64 content before setting the url', async function () {
        await driver.setClipboard(URL_B64, 'url', 'xpc');
        assert.strictEqual(pasteboardService.setUrl.calledOnceWithExactly(URL_STRING), true);
        assert.strictEqual(pasteboardService.setText.notCalled, true);
      });

      it('should pass the decoded image bytes', async function () {
        await driver.setClipboard(TEXT_B64, 'image', 'xpc');
        assert.strictEqual(pasteboardService.setImage.calledOnce, true);
        assert.deepStrictEqual(pasteboardService.setImage.firstCall.args[0], Buffer.from(TEXT));
        assert.strictEqual(pasteboardService.setText.notCalled, true);
      });

      for (const contentType of ['plaintext', 'url', 'image']) {
        it(`should reject malformed base64 ${contentType} content without touching the pasteboard`, async function () {
          await assert.rejects(driver.setClipboard('A', contentType, 'xpc'), /Cannot decode the pasteboard content/);
          assert.strictEqual(requireTunnelService.notCalled, true);
          assert.strictEqual(pasteboardService.setText.notCalled, true);
          assert.strictEqual(pasteboardService.setUrl.notCalled, true);
          assert.strictEqual(pasteboardService.setImage.notCalled, true);
        });
      }

      for (const content of ['AA', 'AAA', 'AA=', 'A===', '=AAA', 'AB=C']) {
        it(`should reject '${content}' as malformed base64`, async function () {
          await assert.rejects(
            driver.setClipboard(content, 'plaintext', 'xpc'),
            /Cannot decode the pasteboard content/,
          );
          assert.strictEqual(requireTunnelService.notCalled, true);
        });
      }

      for (const [content, text] of [
        ['AAAA', '\u0000\u0000\u0000'],
        ['AAA=', '\u0000\u0000'],
        ['AA==', '\u0000'],
      ] as const) {
        it(`should accept '${content}' as valid base64`, async function () {
          await driver.setClipboard(content, 'plaintext', 'xpc');
          assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(text), true);
        });
      }

      for (const contentType of [undefined, 'plaintext', 'url']) {
        it(`should reject invalid UTF-8 ${contentType ?? 'default'} content before the service starts`, async function () {
          // '/w==' is valid base64 for the single byte 0xFF
          await assert.rejects(driver.setClipboard('/w==', contentType, 'xpc'), errors.InvalidArgumentError);
          assert.strictEqual(requireTunnelService.notCalled, true);
          assert.strictEqual(pasteboardService.setText.notCalled, true);
          assert.strictEqual(pasteboardService.setUrl.notCalled, true);
        });
      }

      it('should pass image bytes that are not valid UTF-8 unchanged', async function () {
        await driver.setClipboard('/w==', 'image', 'xpc');
        assert.strictEqual(pasteboardService.setImage.calledOnce, true);
        assert.deepStrictEqual(pasteboardService.setImage.firstCall.args[0], Buffer.from([0xff]));
      });

      it('should match the content type in any letter case', async function () {
        await driver.setClipboard(TEXT_B64, 'Image', 'xpc');
        await driver.setClipboard(URL_B64, 'URL', 'xpc');
        assert.strictEqual(pasteboardService.setImage.calledOnce, true);
        assert.strictEqual(pasteboardService.setUrl.calledOnceWithExactly(URL_STRING), true);
        assert.strictEqual(pasteboardService.setText.notCalled, true);
      });

      for (const contentType of ['img', 'text', 5]) {
        it(`should reject the content type ${JSON.stringify(contentType)} before the service starts`, async function () {
          await assert.rejects(driver.setClipboard(TEXT_B64, contentType as any, 'xpc'), /Unsupported pasteboard/);
          assert.strictEqual(requireTunnelService.notCalled, true);
        });
      }

      it('should pass a multi-MB plaintext payload', async function () {
        const text = 'h\u00e9llo '.repeat(1024 * 1024);
        await driver.setClipboard(Buffer.from(text, 'utf8').toString('base64'), 'plaintext', 'xpc');
        assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(text), true);
      });

      it('should reject multi-MB plaintext that ends in an invalid UTF-8 byte', async function () {
        const data = Buffer.concat([Buffer.alloc(8 * 1024 * 1024, 0x61), Buffer.from([0xff])]);
        await assert.rejects(
          driver.setClipboard(data.toString('base64'), 'plaintext', 'xpc'),
          errors.InvalidArgumentError,
        );
        assert.strictEqual(requireTunnelService.notCalled, true);
      });

      it('should treat a null content type as plaintext', async function () {
        await driver.setClipboard(TEXT_B64, null as any, 'xpc');
        assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(TEXT), true);
      });

      it('should pass a multi-MB image payload', async function () {
        const image = Buffer.alloc(8 * 1024 * 1024, 0xab);
        await driver.setClipboard(image.toString('base64'), 'image', 'xpc');
        assert.strictEqual(pasteboardService.setImage.calledOnce, true);
        assert.strictEqual(image.equals(pasteboardService.setImage.firstCall.args[0]), true);
      });

      it('should clear the text for empty content', async function () {
        await driver.setClipboard('', 'plaintext', 'xpc');
        assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(''), true);
      });

      for (const [name, content] of [
        ['an empty array', []],
        ['an object', {}],
        ['a number', 0],
        ['null', null],
      ] as const) {
        it(`should reject ${name} as content before starting the pasteboard service`, async function () {
          await assert.rejects(driver.setClipboard(content as any, 'plaintext', 'xpc'), errors.InvalidArgumentError);
          assert.strictEqual(requireTunnelService.notCalled, true);
          assert.strictEqual(pasteboardService.setText.notCalled, true);
        });
      }

      it('should ignore line breaks in the base64 content', async function () {
        await driver.setClipboard('aGVs\nbG8=', 'plaintext', 'xpc');
        assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(TEXT), true);
      });

      it('should ignore whitespace around and inside the base64 content', async function () {
        await driver.setClipboard(' \taGVs\r\nbG8=\n', 'plaintext', 'xpc');
        assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(TEXT), true);
      });

      for (const [content, contentType] of [
        ['\u65e5\u672c\u8a9e', 'plaintext'],
        ['\u041f\u0440\u0438\u0432\u0435\u0442', 'plaintext'],
        ['\u041f\u0440\u0438\u0432\u0435\u0442', 'url'],
        ['----', 'image'],
        ['aGVs-bG8=', 'plaintext'],
        ['aGVs_bG8=', 'plaintext'],
      ] as const) {
        it(`should reject '${content}' as ${contentType} without clearing the clipboard`, async function () {
          // Any write replaces the seeded content, like a real pasteboard
          let clipboard = TEXT;
          pasteboardService.getText.callsFake(async () => clipboard);
          for (const setter of [pasteboardService.setText, pasteboardService.setUrl, pasteboardService.setImage]) {
            setter.callsFake(async (value: unknown) => {
              clipboard = typeof value === 'string' ? value : '';
            });
          }
          await assert.rejects(
            driver.setClipboard(content, contentType, 'xpc'),
            (e: Error) =>
              e instanceof errors.InvalidArgumentError && /Cannot decode the pasteboard content/.test(e.message),
          );
          assert.strictEqual(requireTunnelService.notCalled, true);
          assert.strictEqual(startPasteboardService.notCalled, true);
          assert.strictEqual(pasteboardService.setText.notCalled, true);
          assert.strictEqual(pasteboardService.setUrl.notCalled, true);
          assert.strictEqual(pasteboardService.setImage.notCalled, true);
          // The seeded clipboard content is still there
          assert.strictEqual(await driver.getClipboard('plaintext', 'xpc'), TEXT_B64);
        });
      }

      for (const content of [' ', '\n', ' \r\n\t']) {
        it(`should still clear the text for whitespace-only content ${JSON.stringify(content)}`, async function () {
          await driver.setClipboard(content, 'plaintext', 'xpc');
          assert.strictEqual(pasteboardService.setText.calledOnceWithExactly(''), true);
        });
      }

      it('should ignore line breaks in multi-MB base64 content', async function () {
        const image = Buffer.alloc(8 * 1024 * 1024, 0xab);
        const wrapped = image.toString('base64').replace(/.{76}/g, '$&\r\n');
        await driver.setClipboard(wrapped, 'image', 'xpc');
        assert.strictEqual(image.equals(pasteboardService.setImage.firstCall.args[0]), true);
      });

      it('should pass a multi-MB url', async function () {
        const url = `https://appium.io/?q=${'a'.repeat(8 * 1024 * 1024)}`;
        await driver.setClipboard(Buffer.from(url).toString('base64'), 'url', 'xpc');
        assert.strictEqual(pasteboardService.setUrl.calledOnceWithExactly(url), true);
      });

      it('should reject a multi-MB url that does not parse before the service starts', async function () {
        const url = `appium.io/${'a'.repeat(8 * 1024 * 1024)}`;
        await assert.rejects(
          driver.setClipboard(Buffer.from(url).toString('base64'), 'url', 'xpc'),
          errors.InvalidArgumentError,
        );
        assert.strictEqual(requireTunnelService.notCalled, true);
      });

      it('should reject a url that does not parse before the service starts', async function () {
        await assert.rejects(
          driver.setClipboard(Buffer.from('appium.io').toString('base64'), 'url', 'xpc'),
          /not a valid URL/,
        );
        assert.strictEqual(requireTunnelService.notCalled, true);
        assert.strictEqual(pasteboardService.setUrl.notCalled, true);
      });

      it('should still pass an empty url through', async function () {
        await driver.setClipboard('', 'url', 'xpc');
        assert.strictEqual(pasteboardService.setUrl.calledOnceWithExactly(''), true);
      });

      it('should reject a content type whose string conversion throws before the service starts', async function () {
        const contentType = {toString: 1} as any;
        await assert.rejects(driver.setClipboard(TEXT_B64, contentType, 'xpc'), errors.InvalidArgumentError);
        assert.strictEqual(requireTunnelService.notCalled, true);
        assert.strictEqual(pasteboardService.setText.notCalled, true);
      });

      it('should close the pasteboard service if setting fails', async function () {
        pasteboardService.setText.rejects(new Error('boom'));
        await assert.rejects(driver.setClipboard(TEXT_B64, 'plaintext', 'xpc'), /boom/);
        assert.strictEqual(pasteboardService.close.calledOnce, true);
      });
    });
  });

  describe('getClipboard', function () {
    it('should request the content type from WDA and return its response', async function () {
      proxyStub.resolves(URL_B64);
      assert.strictEqual(await driver.getClipboard('url'), URL_B64);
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

      it('should return the text encoded into base64', async function () {
        assert.strictEqual(await driver.getClipboard('plaintext', 'xpc'), TEXT_B64);
        assert.strictEqual(pasteboardService.close.calledOnce, true);
        assert.strictEqual(proxyStub.notCalled, true);
      });

      it('should encode non-ASCII text as UTF-8', async function () {
        const text = 'h\u00e9llo \u2713';
        pasteboardService.getText.resolves(text);
        assert.strictEqual(await driver.getClipboard('plaintext', 'xpc'), Buffer.from(text, 'utf8').toString('base64'));
      });

      it('should return the url encoded into base64', async function () {
        assert.strictEqual(await driver.getClipboard('url', 'xpc'), URL_B64);
        assert.strictEqual(pasteboardService.getText.notCalled, true);
      });

      it('should return the image encoded into base64', async function () {
        assert.strictEqual(await driver.getClipboard('image', 'xpc'), TEXT_B64);
        assert.strictEqual(pasteboardService.getText.notCalled, true);
      });

      it('should match the content type in any letter case', async function () {
        assert.strictEqual(await driver.getClipboard('Image', 'xpc'), TEXT_B64);
        assert.strictEqual(pasteboardService.getImage.calledOnce, true);
        assert.strictEqual(pasteboardService.getText.notCalled, true);
      });

      it('should reject an unsupported content type before the service starts', async function () {
        await assert.rejects(driver.getClipboard('img', 'xpc'), errors.InvalidArgumentError);
        assert.strictEqual(requireTunnelService.notCalled, true);
      });

      it('should reject a content type whose string conversion throws before the service starts', async function () {
        const contentType = {toString: 1} as any;
        await assert.rejects(driver.getClipboard(contentType, 'xpc'), errors.InvalidArgumentError);
        assert.strictEqual(requireTunnelService.notCalled, true);
      });

      it('should return an empty string if the pasteboard is empty', async function () {
        pasteboardService.getText.resolves(undefined);
        assert.strictEqual(await driver.getClipboard('plaintext', 'xpc'), '');
      });

      it('should close the pasteboard service if getting fails', async function () {
        pasteboardService.getText.rejects(new Error('boom'));
        await assert.rejects(driver.getClipboard('plaintext', 'xpc'), /boom/);
        assert.strictEqual(pasteboardService.close.calledOnce, true);
      });
    });
  });
});
