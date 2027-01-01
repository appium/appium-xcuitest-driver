import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import sinon from 'sinon';

import {validateSessionCapabilities} from '../../../lib/capabilities/session.js';

describe('validateSessionCapabilities', function () {
  function validate(caps: Record<string, unknown>) {
    const log = {
      info: sinon.spy(),
      warn: sinon.spy(),
      errorWithException: sinon.spy((e: string | Error) => new Error(String(e))),
    };
    const helpers = {parseCapsArray: (cap: string | string[]) => [cap].flat()};
    const result: Record<string, unknown> = {platformName: 'iOS', platformVersion: '18.0', ...caps};
    validateSessionCapabilities(result as any, log, helpers);
    return {caps: result, log};
  }

  it('should mention a missing app and bundleId', function () {
    sinon.assert.calledOnceWithMatch(validate({}).log.info, /neither an app nor a bundleId/);
    sinon.assert.notCalled(validate({bundleId: 'com.example.App'}).log.info);
    sinon.assert.notCalled(validate({browserName: 'Safari'}).log.info);
  });

  it('should warn if both app and browserName are provided', function () {
    const {log} = validate({app: '/tmp/My.app', browserName: 'Safari'});
    sinon.assert.calledOnceWithMatch(log.warn, /'app' and a 'browserName'/);
  });

  it('should parse processArguments given as a JSON string', function () {
    const {caps} = validate({processArguments: '{"args": ["a"], "env": {"b": "c"}}'});
    assert.deepStrictEqual(caps.processArguments, {args: ['a'], env: {b: 'c'}});
  });

  it('should reject invalid processArguments', function () {
    for (const processArguments of ['{bad json', '{"args": "a"}', {env: ['a']}, ['a']]) {
      assert.throws(() => validate({processArguments}), /processArguments/, JSON.stringify(processArguments));
    }
  });

  it('should turn the webview bundle id capabilities into arrays', function () {
    const {caps} = validate({additionalWebviewBundleIds: 'a', ignoredWebviewBundleIds: 'b'});
    assert.deepStrictEqual(caps.additionalWebviewBundleIds, ['a']);
    assert.deepStrictEqual(caps.ignoredWebviewBundleIds, ['b']);
  });
});
