import assert from 'node:assert/strict';
import {describe, it, before, after} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

import type {Browser} from 'webdriverio';

import {getUICatalogCaps} from '../desired.js';
import {ciSkip} from '../helpers/ci.js';
import {initSession, deleteSession, SESSION_TEST_OPTIONS} from '../helpers/session.js';

describe('XCUITestDriver - performance', function () {
  // 'Time Profiler' requires kernel-level CPU sampling (kperf/kdebug) that needs a one-time
  // Instruments authorization grant on the host Mac; 'Network' needs no special permissions
  // and is supported on simulators, so it exercises the same start/stop/report flow reliably.
  const profileName = 'Network';

  let driver: Browser;

  describe('record performance metrics', {skip: ciSkip('needs host Instruments (xctrace)')}, function () {
    before(async function () {
      const uiCatalogCaps = await getUICatalogCaps();
      driver = await initSession(uiCatalogCaps);
    }, SESSION_TEST_OPTIONS);
    after(async function () {
      await deleteSession();
    });

    it('should return recorded trace file on stop', async function () {
      await driver.execute('mobile: startPerfRecord', {
        profileName,
      });
      await delay(5000);
      const result = await driver.execute('mobile: stopPerfRecord', {
        profileName,
      });
      assert.notStrictEqual((result as unknown as string).length, 0);
    });
  });
});
