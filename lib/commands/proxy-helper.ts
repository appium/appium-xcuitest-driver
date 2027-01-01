import {errors, routeToCommandName} from 'appium/driver.js';

import type {XCUITestDriver} from '../driver.js';
import {TimeoutError, withTimeout} from '../utils/index.js';
import type {AllowedHttpMethod} from './types.js';

declare module '../driver.js' {
  interface XCUITestDriver {
    proxyCommand<TReq = any, TRes = unknown>(
      ...args: Parameters<typeof proxyCommand<TReq, TRes>>
    ): ReturnType<typeof proxyCommand<TReq, TRes>>;
  }
}

const GET = 'GET';
const POST = 'POST';
const DELETE = 'DELETE';
const SUPPORTED_METHODS = Object.freeze(new Set([GET, POST, DELETE] as const));

const WDA_ROUTES = {
  '/wda/elements/attributes': {
    POST: 'getAttribute',
  },
  '/wda/screen': {
    GET: 'getScreenInfo',
  },
  '/wda/alert/buttons': {
    GET: 'getAlertButtons',
  },
  '/wda/apps/launch': {
    POST: 'mobileLaunchApp',
  },
  '/wda/apps/terminate': {
    POST: 'mobileTerminateApp',
  },
  '/wda/apps/activate': {
    POST: 'mobileActivateApp',
  },
  '/wda/apps/state': {
    POST: 'mobileQueryAppState',
  },
  '/wda/keys': {
    POST: 'keys',
  },
  '/wda/touch_id': {
    POST: 'touchId',
  },
  '/wda/keyboard/dismiss': {
    POST: 'mobileHideKeyboard',
  },
  '/wda/lock': {
    POST: 'lock',
  },
  '/wda/unlock': {
    POST: 'unlock',
  },
  '/wda/locked': {
    GET: 'isLocked',
  },
} as const;

/**
 * Proxies a command to WebDriverAgent
 *
 * @template TReq - Request body type
 * @template TRes - Response type
 * @param url - The endpoint URL
 * @param method - HTTP method to use
 * @param body - Optional request body
 * @param isSessionCommand - Whether this is a session command (default: true)
 * @returns Promise resolving to the response
 */
export async function proxyCommand<TReq = any, TRes = unknown>(
  this: XCUITestDriver,
  url: string,
  method: AllowedHttpMethod,
  body?: TReq,
  isSessionCommand: boolean = true,
): Promise<TRes> {
  if (this.shutdownUnexpectedly) {
    return undefined as TRes;
  }

  if (!url) {
    throw this.log.errorWithException('Proxying requires an endpoint');
  } else if (!SUPPORTED_METHODS.has(method)) {
    throw this.log.errorWithException(
      `Proxying only works for the following HTTP methods: ${[...SUPPORTED_METHODS].join(', ')}`,
    );
  }

  const proxy = isSessionCommand ? this.wda.jwproxy : this.wda.noSessionProxy;
  if (!proxy) {
    throw new Error('Cannot call proxyCommand without WDA proxy active');
  }

  let cmdName = wdaRouteToCommandName(url, method) || routeToCommandName(url, method);
  const timeout = this._getCommandTimeout(cmdName);
  if (!cmdName) {
    // this should never happen except when adding new routes
    cmdName = 'Unknown'; // just for logging purposes below
    this.log.info(`Proxying to WDA with an unknown route: ${method} ${url}`);
  }

  if (!timeout) {
    return (await proxy.command(url, method, body)) as TRes;
  }

  this.log.debug(`Setting custom timeout to ${timeout} ms for '${cmdName}' command`);
  try {
    return (await withTimeout(
      proxy.command(url, method, body),
      timeout,
      `The driver did not receive any response from the '${cmdName}' command within ${timeout} ms`,
    )) as TRes;
  } catch (e) {
    if (!(e instanceof TimeoutError)) {
      throw e;
    }
    proxy.cancelActiveRequests();
    const domainError = new errors.TimeoutError(e.message);
    await this.startUnexpectedShutdown(domainError);
    throw domainError;
  }
}

function wdaRouteToCommandName(endpoint: string, method: AllowedHttpMethod): string | undefined {
  if (method === POST && /^\/wda\/element\/[^/]+\/attributes$/.test(endpoint)) {
    return 'getAttribute';
  }
  if (endpoint in WDA_ROUTES) {
    return (WDA_ROUTES as Record<string, any>)[endpoint]?.[method];
  }
}
