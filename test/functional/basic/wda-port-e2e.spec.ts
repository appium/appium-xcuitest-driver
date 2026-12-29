import assert from 'node:assert/strict';
import {describe, it, after} from 'node:test';

import axios from 'axios';

import {amendCapabilities, getUICatalogCaps} from '../desired.js';
import {initSession, deleteSession, HOST, SESSION_TEST_OPTIONS} from '../helpers/session.js';

const CUSTOM_WDA_LOCAL_PORT = 6000;

describe('XCUITestDriver - wdaLocalPort', function () {
  after(async function () {
    await deleteSession();
  });

  it('should run WebDriverAgent on the specified port', SESSION_TEST_OPTIONS, async function () {
    const caps = amendCapabilities(await getUICatalogCaps(), {
      'appium:wdaLocalPort': CUSTOM_WDA_LOCAL_PORT,
    });
    await initSession(caps);
    await assert.doesNotReject(axios({url: `http://${HOST}:${CUSTOM_WDA_LOCAL_PORT}/status`}));
  });
});
