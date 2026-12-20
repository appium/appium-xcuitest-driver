import assert from 'node:assert/strict';
import {describe, it, beforeEach} from 'node:test';

import {errors} from 'appium/driver.js';
import sinon from 'sinon';

import {PasteboardClient} from '../../../lib/device/pasteboard-client.js';

describe('PasteboardClient', function () {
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
  let client: PasteboardClient;

  beforeEach(function () {
    pasteboardService = {
      setText: sinon.stub().resolves(),
      getText: sinon.stub().resolves(undefined),
      setUrl: sinon.stub().resolves(),
      getUrl: sinon.stub().resolves(undefined),
      setImage: sinon.stub().resolves(),
      getImage: sinon.stub().resolves(undefined),
      close: sinon.stub().resolves(),
    };
    startPasteboardService = sinon.stub().resolves(pasteboardService);
    requireTunnelService = sinon
      .stub()
      .callsFake(async (_feature: string, operation: (services: any) => Promise<any>) =>
        operation({startPasteboardService}),
      );
    client = new PasteboardClient('udid', {requireTunnelService} as any);
  });

  describe('getPasteboard', function () {
    for (const contentType of [undefined, 'plaintext', 'url', 'image']) {
      it(`should return undefined if the pasteboard holds no ${contentType ?? 'default'} content`, async function () {
        assert.strictEqual(await client.getPasteboard(contentType), undefined);
        assert.strictEqual(startPasteboardService.calledOnceWithExactly('udid'), true);
        assert.strictEqual(pasteboardService.close.calledOnce, true);
      });
    }

    it('should encode the text as UTF-8 base64', async function () {
      pasteboardService.getText.resolves('h\u00e9llo');
      const expected = Buffer.from('h\u00e9llo', 'utf8').toString('base64');
      assert.strictEqual(await client.getPasteboard('plaintext'), expected);
    });

    it('should encode the url as base64', async function () {
      pasteboardService.getUrl.resolves(new URL('https://appium.io/'));
      assert.strictEqual(await client.getPasteboard('url'), Buffer.from('https://appium.io/').toString('base64'));
    });

    it('should encode the image bytes as base64', async function () {
      pasteboardService.getImage.resolves(Buffer.from([0x89, 0x50, 0xff]));
      assert.strictEqual(await client.getPasteboard('IMAGE'), Buffer.from([0x89, 0x50, 0xff]).toString('base64'));
    });

    it('should reject an unsupported content type before starting the pasteboard service', async function () {
      await assert.rejects(client.getPasteboard('jpeg'), errors.InvalidArgumentError);
      assert.strictEqual(requireTunnelService.notCalled, true);
    });
  });

  describe('setPasteboard', function () {
    it('should set the decoded text by default', async function () {
      await client.setPasteboard(Buffer.from('hello').toString('base64'));
      assert.strictEqual(pasteboardService.setText.calledOnceWithExactly('hello'), true);
      assert.strictEqual(pasteboardService.close.calledOnce, true);
    });

    it('should set the decoded url', async function () {
      await client.setPasteboard(Buffer.from('https://appium.io/').toString('base64'), 'Url');
      assert.strictEqual(pasteboardService.setUrl.calledOnceWithExactly('https://appium.io/'), true);
    });

    it('should set the image bytes unchanged, even if they are not valid UTF-8', async function () {
      const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe]);
      await client.setPasteboard(image.toString('base64'), 'image');
      assert.strictEqual(image.equals(pasteboardService.setImage.firstCall.args[0]), true);
    });

    for (const [name, content, contentType] of [
      ['text that is not valid UTF-8', '/w==', 'plaintext'],
      ['a url that is not valid UTF-8', '/w==', 'url'],
      ['malformed base64', 'A', 'plaintext'],
      ['an unsupported content type', 'aGVsbG8=', 'html'],
    ] as const) {
      it(`should reject ${name} before starting the pasteboard service`, async function () {
        await assert.rejects(client.setPasteboard(content, contentType), errors.InvalidArgumentError);
        assert.strictEqual(requireTunnelService.notCalled, true);
        assert.strictEqual(startPasteboardService.notCalled, true);
      });
    }

    it('should close the pasteboard service if setting fails', async function () {
      pasteboardService.setUrl.rejects(new Error('boom'));
      await assert.rejects(client.setPasteboard(Buffer.from('https://appium.io/').toString('base64'), 'url'), /boom/);
      assert.strictEqual(pasteboardService.close.calledOnce, true);
    });
  });
});
