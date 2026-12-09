import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {bidiEventMap} from '../../lib/bidi-event-map.js';
import {
  CONTEXT_UPDATED_EVENT,
  LOG_ENTRY_ADDED_EVENT,
  NETWORK_MONITOR_EVENT,
  SYSTEM_MONITOR_EVENT,
} from '../../lib/commands/bidi/constants.js';
import {
  MEDIA_ENDED_EVENT,
  MEDIA_FORMAT_CHANGED_EVENT,
  MEDIA_STARTED_EVENT,
  MEDIA_UNITS_EVENT,
} from '../../lib/device/media-stream/constants.js';
import {XCUITestDriver} from '../../lib/driver.js';

describe('BiDi event map', function () {
  const declared = Object.entries(bidiEventMap).flatMap(([module, events]) =>
    Object.keys(events).map((event) => `${module}.${event}`),
  );

  it('should declare the events that the driver emits', function () {
    for (const event of [
      LOG_ENTRY_ADDED_EVENT,
      CONTEXT_UPDATED_EVENT,
      NETWORK_MONITOR_EVENT,
      SYSTEM_MONITOR_EVENT,
      MEDIA_STARTED_EVENT,
      MEDIA_FORMAT_CHANGED_EVENT,
      MEDIA_UNITS_EVENT,
      MEDIA_ENDED_EVENT,
    ]) {
      assert.ok(declared.includes(event), event);
    }
  });

  it('should not declare anything else', function () {
    assert.equal(declared.length, 8);
  });

  it('should be exposed by the driver class', function () {
    assert.equal(XCUITestDriver.newBidiEvents, bidiEventMap);
  });
});
