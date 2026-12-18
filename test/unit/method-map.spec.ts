import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {XCUITestDriver} from '../../lib/driver.js';
import {executeMethodMap} from '../../lib/execute-method-map.js';
import {newMethodMap} from '../../lib/method-map.js';

// The commands are declared on the driver type through module augmentation, but attached to the
// prototype at runtime (`Object.assign(XCUITestDriver.prototype, ...)` in lib/driver.ts), so a
// command name the type check accepts may still be missing at runtime.
const prototype = XCUITestDriver.prototype as unknown as Record<string, unknown>;

describe('method map', function () {
  it('should only map routes to commands that the driver implements', function () {
    for (const [route, methods] of Object.entries(newMethodMap)) {
      for (const [method, spec] of Object.entries(methods as Record<string, {command: string}>)) {
        assert.strictEqual(typeof prototype[spec.command], 'function', `${method} ${route} -> ${spec.command}`);
      }
    }
  });

  it('should only map execute methods to commands that the driver implements', function () {
    for (const [name, spec] of Object.entries(executeMethodMap)) {
      assert.strictEqual(typeof prototype[spec.command], 'function', `${name} -> ${spec.command}`);
    }
  });

  it('should pass the hide keyboard options in signature order', function () {
    const {makeArgs} = newMethodMap['/session/:sessionId/appium/device/hide_keyboard'].POST.payloadParams;
    assert.deepStrictEqual(makeArgs({strategy: 'pressKey', key: 'Done'}), ['pressKey', 'Done', undefined, undefined]);
  });
});
