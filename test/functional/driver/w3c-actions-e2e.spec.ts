import assert from 'node:assert/strict';
import {after, before, beforeEach, describe, it} from 'node:test';

import * as semver from 'semver';
import type {Browser} from 'webdriverio';

import {deleteSession, initSession} from '../helpers/session.js';

// Requires WDA 17.9.0 or newer and its IntegrationApp (Touch Event Recorder).
// Use the signed IntegrationApp bundle id when running on a physical device.
const {INPUT_EVENTS_UDID, INPUT_EVENTS_WDA_URL, INPUT_EVENTS_BUNDLE_ID} = process.env;

describe(
  'native W3C action ticks',
  {skip: !INPUT_EVENTS_UDID || !INPUT_EVENTS_WDA_URL || !INPUT_EVENTS_BUNDLE_ID},
  () => {
    let driver: Browser;
    const zero = {type: 'pause', duration: 0} as const;
    const clock = {type: 'none', id: 'clock', actions: [zero, zero, {type: 'pause', duration: 400}]};
    const down = {type: 'pointerDown', button: 0, pressure: 0};
    const up = {type: 'pointerUp', button: 0};
    let move: {type: string; x: number; y: number; duration: number; origin: string};

    before(async () => {
      const status = await fetch(`${INPUT_EVENTS_WDA_URL?.replace(/\/$/, '')}/status`, {
        signal: AbortSignal.timeout(10000),
      });
      assert.ok(status.ok, `WDA /status returned HTTP ${status.status}`);
      const {value} = (await status.json()) as {value?: {build?: {version?: unknown}}};
      const version = value?.build?.version;
      assert.ok(
        typeof version === 'string' && semver.satisfies(version, '>=17.9.0'),
        `Expected WDA 17.9.0 or newer, got ${JSON.stringify(version)}`,
      );

      driver = await initSession({
        platformName: 'iOS',
        'appium:automationName': 'XCUITest',
        'appium:udid': INPUT_EVENTS_UDID,
        'appium:webDriverAgentUrl': INPUT_EVENTS_WDA_URL,
        'appium:bundleId': INPUT_EVENTS_BUNDLE_ID,
        'appium:noReset': true,
        'appium:forceAppLaunch': true,
      });
      await driver.$('~input-events').click();
      const pad = await driver.$('~input_pad');
      const {x, y, width, height} = await driver.getElementRect(pad.elementId);
      move = {
        type: 'pointerMove',
        x: Math.round(x + width / 2) - 60,
        y: Math.round(y + height / 2),
        duration: 0,
        origin: 'viewport',
      };
    });

    after(async () => await deleteSession());
    beforeEach(async () => await driver.$('~input_reset').click());

    async function read() {
      await driver.$('~input_read').click();
      const json = await driver.$('~event_history').getAttribute('label');
      assert.ok(json);
      const report = JSON.parse(json) as {
        activePointers: number;
        lastDurationMs: number;
        eventCount: number;
      };
      assert.equal(report.activePointers, 0);
      return report;
    }

    it('waits for the other source on a zero pause', async () => {
      await driver.performActions([
        {type: 'pointer', id: 'finger', parameters: {pointerType: 'mouse'}, actions: [move, down, zero, up]},
        clock,
      ]);
      const report = await read();
      assert.equal(report.eventCount, 2);
      assert.ok(report.lastDurationMs >= 350, JSON.stringify(report));
    });
  },
);
