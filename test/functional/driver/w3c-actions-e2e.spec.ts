import assert from 'node:assert/strict';
import {after, before, beforeEach, describe, it} from 'node:test';

import type {Browser} from 'webdriverio';

import {deleteSession, initSession} from '../helpers/session.js';

// Opt in with a running WDA and its installed IntegrationApp (Touch Event Recorder).
// Use the signed IntegrationApp bundle id when running on a physical device.
// Set INPUT_EVENTS_NATIVE_POINTERS=1 on iPad with a mouse/pen-capable WDA and recorder.
const useNativePointerTypes = process.env.INPUT_EVENTS_NATIVE_POINTERS === '1';
const {INPUT_EVENTS_UDID, INPUT_EVENTS_WDA_URL, INPUT_EVENTS_BUNDLE_ID} = process.env;

describe(
  'native W3C action ticks and pointer types',
  {skip: !INPUT_EVENTS_UDID || !INPUT_EVENTS_WDA_URL || !INPUT_EVENTS_BUNDLE_ID},
  () => {
    let driver: Browser;
    const finger = {type: 'pointer', id: 'finger', parameters: {pointerType: 'touch'}} as const;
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
        ...(useNativePointerTypes && {'appium:useNativePointerTypes': true}),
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
        mouseHovers: number;
        events: {
          action: string;
          buttonState: number;
          eventTime: number;
          pointers: {x: number; toolType: number; altitude?: number; azimuth?: number; roll?: number}[];
        }[];
      };
      assert.equal(report.activePointers, 0);
      return report;
    }

    it('waits for the other source on a zero pause', async () => {
      await driver.performActions([
        {
          ...finger,
          parameters: {pointerType: useNativePointerTypes ? 'touch' : 'mouse'},
          actions: [move, down, zero, up],
        },
        clock,
      ]);
      const report = await read();
      assert.equal(report.eventCount, 2);
      assert.equal(report.events[0].pointers[0].toolType, 0); // UITouchTypeDirect
      assert.ok(report.lastDurationMs >= 350, JSON.stringify(report));
    });

    it('uses the session default for an unspecified pointer type at an element origin', async () => {
      const pad = await driver.$('~input_pad');
      const origin = {'element-6066-11e4-a52e-4f735466cecf': pad.elementId};
      const position = {...move, origin, x: 0, y: 0};
      await driver.performActions([{type: 'pointer', id: 'implicit', actions: [position, down, up]}]);
      const {events} = await read();
      assert.deepEqual(
        events.map(({action}) => action),
        ['ACTION_DOWN', 'ACTION_UP'],
      );
      assert.equal(events[0].pointers[0].toolType, useNativePointerTypes ? 3 : 0);
      assert.ok(Math.abs(events[0].pointers[0].x - (move.x + 60)) <= 2);
    });

    it('interpolates a move with omitted duration over the shared tick', async () => {
      await driver.performActions([
        clock,
        {
          ...finger,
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
      await driver.performActions([{...finger, actions: [move, down, jump, up]}, clock]);
      const {events, lastDurationMs} = await read();
      const arrival = events.find((event) => event.pointers[0].x > move.x + 100);
      assert.ok(arrival);
      assert.ok(arrival.eventTime - events[0].eventTime < 100);
      assert.ok(lastDurationMs >= 350);
    });

    it('holds still until the move tick even when another source supplies the wait', async () => {
      const drag = {type: 'pointerMove', x: 120, y: 0, origin: 'pointer', duration: 200};
      await driver.performActions([{...finger, actions: [move, down, zero, drag, up]}, clock]);
      const {events} = await read();
      const firstMove = events.find((event) => event.pointers[0].x > move.x + 10);
      assert.ok(firstMove);
      assert.ok(firstMove.eventTime - events[0].eventTime >= 350);
      assert.ok(events.at(-1)!.pointers[0].x > move.x + 100);
    });

    describe('native pointer types', {skip: !useNativePointerTypes}, () => {
      const mouse = {type: 'pointer', id: 'mouse', parameters: {pointerType: 'mouse'}} as const;
      const pen = {type: 'pointer', id: 'pen', parameters: {pointerType: 'pen'}} as const;
      const drag = {type: 'pointerMove', origin: 'pointer', x: 120, y: 0, duration: 300};
      const gap = {type: 'pause', duration: 100};

      it('delivers primary, middle and secondary mouse clicks and a drag', async () => {
        const clicks = [0, 1, 2].flatMap((button) => [{...down, button}, {...up, button}, gap]);
        await driver.performActions([{...mouse, actions: [move, ...clicks, down, drag, up]}]);
        const {events, lastDurationMs} = await read();
        assert.ok(Math.abs(lastDurationMs - drag.duration) <= 65, String(lastDurationMs));
        const contacts = events.filter(({action}) => action !== 'ACTION_MOVE');
        assert.deepEqual(
          contacts.map(({buttonState}) => buttonState),
          [1, 1, 4, 4, 2, 2, 1, 1],
        );
        assert.ok(events.every(({pointers}) => pointers[0].toolType === 3)); // UITouchTypeIndirectPointer
        assert.ok(events.some(({action}) => action === 'ACTION_MOVE'));
        assert.ok(Math.abs(events.at(-1)!.pointers[0].x - move.x - 120) <= 2);
      });

      it('hovers without touching the screen', async () => {
        // iPadOS can suppress the first hover after the reset button is tapped.
        // Traverse the pad in both directions without pressing a button.
        const across = {...drag, duration: 750};
        const back = {...across, x: -across.x};
        await driver.performActions([{...mouse, actions: [{type: 'pause', duration: 1500}, move, across, back]}]);
        const report = await read();
        assert.ok(report.mouseHovers > 0);
        assert.equal(report.eventCount, 0);
      });

      it('delivers a Pencil stroke with shared timing, angles and roll', async () => {
        const press = {...down, pressure: 0.65, altitudeAngle: 0.7, azimuthAngle: 1.1, twist: 70};
        const stroke = {...drag, tiltX: 0, tiltY: 45};
        await driver.performActions([{...pen, actions: [move, press, zero, stroke, up]}, clock]);
        const {events, lastDurationMs} = await read();
        assert.ok(events.every(({pointers}) => pointers[0].toolType === 2)); // UITouchTypePencil
        assert.deepEqual(
          events.filter((e) => e.action !== 'ACTION_MOVE').map((e) => e.action),
          ['ACTION_DOWN', 'ACTION_UP'],
        );
        const start = events[0].pointers[0];
        const end = events.at(-1)!.pointers[0];
        assert.ok(Math.abs(start.altitude! - 0.7) < 0.01);
        assert.ok(Math.abs(start.azimuth! - 1.1) < 0.01);
        if (start.roll !== undefined) {
          assert.ok(Math.abs(start.roll - (70 * Math.PI) / 180) < 0.01);
        }
        assert.ok(Math.abs(end.altitude! - Math.PI / 4) < 0.01);
        assert.ok(Math.abs(end.azimuth! - Math.PI / 2) < 0.01);
        assert.ok(Math.abs(end.x - start.x - 120) <= 2);
        assert.ok(Math.abs(lastDurationMs - 700) <= 75, String(lastDurationMs));
      });

      it('preserves a short pause between two pen taps', async () => {
        await driver.performActions([{...pen, actions: [move, down, up, gap, down, up]}]);
        const {events} = await read();
        const contacts = events.filter(({action}) => action !== 'ACTION_MOVE');
        assert.deepEqual(
          contacts.map(({action}) => action),
          ['ACTION_DOWN', 'ACTION_UP', 'ACTION_DOWN', 'ACTION_UP'],
        );
        assert.ok(contacts.every(({pointers}) => pointers[0].toolType === 2));
        const elapsed = contacts[2].eventTime - contacts[1].eventTime;
        assert.ok(Math.abs(elapsed - gap.duration) <= 50, String(elapsed));
      });

      it('returns an unsupported pen operation without synthesizing a finger', async () => {
        await assert.rejects(driver.performActions([{...pen, actions: [move]}]), /unsupported operation/i);
        assert.equal((await read()).eventCount, 0);
      });
    });

    it('rejects a fractional duration before starting the gesture', async () => {
      await assert.rejects(
        driver.performActions([{...finger, actions: [move, down, {type: 'pause', duration: 1.5}, up]}]),
        /invalid argument.*duration/is,
      );
      assert.equal((await read()).eventCount, 0);
    });

    it('rejects a bad final pressure before sending the first contact', async () => {
      await assert.rejects(
        driver.performActions([{...finger, actions: [move, down, {...up, pressure: 1.1}]}]),
        /invalid argument.*pressure/is,
      );
      assert.equal((await read()).eventCount, 0);
    });
  },
);
