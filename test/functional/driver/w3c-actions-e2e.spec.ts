import assert from 'node:assert/strict';
import {after, before, beforeEach, describe, it} from 'node:test';

import type {Browser} from 'webdriverio';

import {deleteSession, initSession} from '../helpers/session.js';

// Opt in with a running WDA and its installed IntegrationApp (Touch Event Recorder).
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
        events: {eventTime: number; pointers: {x: number}[]}[];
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

    it('interpolates a move with omitted duration over the shared tick', async () => {
      await driver.performActions([
        clock,
        {
          type: 'pointer',
          id: 'finger',
          actions: [move, down, {type: 'pointerMove', x: 120, y: 0, origin: 'pointer'}, up],
        },
      ]);
      const report = await read();
      assert.ok(report.lastDurationMs >= 350, JSON.stringify(report));
      const xs = report.events.map((event) => event.pointers[0].x);
      assert.ok(xs.some((x) => x > move.x + 20 && x < move.x + 100));
      assert.ok(xs.at(-1)! > move.x + 100);
    });

    it('finishes an explicit zero move at the start of the tick and holds until release', async () => {
      const jump = {type: 'pointerMove', x: 120, y: 0, origin: 'pointer', duration: 0};
      await driver.performActions([{type: 'pointer', id: 'finger', actions: [move, down, jump, up]}, clock]);
      const {events, lastDurationMs} = await read();
      const arrival = events.find((event) => event.pointers[0].x > move.x + 100);
      assert.ok(arrival);
      assert.ok(arrival.eventTime - events[0].eventTime < 100);
      assert.ok(lastDurationMs >= 350);
    });

    it('holds still until the move tick even when another source supplies the wait', async () => {
      const drag = {type: 'pointerMove', x: 120, y: 0, origin: 'pointer', duration: 200};
      await driver.performActions([{type: 'pointer', id: 'finger', actions: [move, down, zero, drag, up]}, clock]);
      const {events} = await read();
      const firstMove = events.find((event) => event.pointers[0].x > move.x + 10);
      assert.ok(firstMove);
      assert.ok(firstMove.eventTime - events[0].eventTime >= 350);
      assert.ok(events.at(-1)!.pointers[0].x > move.x + 100);
    });

    it('rejects a fractional duration before starting the gesture', async () => {
      await assert.rejects(
        driver.performActions([
          {type: 'pointer', id: 'finger', actions: [move, down, {type: 'pause', duration: 1.5}, up]},
        ]),
        /invalid argument.*duration/is,
      );
      assert.equal((await read()).eventCount, 0);
    });

    it('rejects a bad final pressure before sending the first contact', async () => {
      await assert.rejects(
        driver.performActions([{type: 'pointer', id: 'finger', actions: [move, down, {...up, pressure: 1.1}]}]),
        /invalid argument.*pressure/is,
      );
      assert.equal((await read()).eventCount, 0);
    });
  },
);
