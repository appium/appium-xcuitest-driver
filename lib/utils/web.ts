import {limitTimeoutMs} from './async.js';

/** The default time budget of an atom */
export const ATOM_WAIT_TIMEOUT_MS = 2 * 60000;

export function prepareInputValue(inp: string | string[] | number): string[] {
  if (![Array.isArray, (x: unknown) => typeof x === 'string', Number.isFinite].some((f) => f(inp))) {
    throw new Error(
      `Only strings, numbers and arrays are supported as input arguments. ` + `Received: ${JSON.stringify(inp)}`,
    );
  }

  if (Array.isArray(inp)) {
    inp = inp.join('');
  } else if (Number.isFinite(inp)) {
    inp = `${inp}`;
  }
  // Code-point split is intended: each key is a single code point
  // oxlint-disable-next-line typescript/no-misused-spread
  return [...String(inp)].map((k) => {
    if (['\uE006', '\uE007'].includes(k)) {
      return '\n';
    }
    if (['\uE003', '\ue017'].includes(k)) {
      return '\b';
    }
    return k;
  });
}

/**
 * Creates a JavaScript cookie string.
 *
 * @param key - Cookie name
 * @param value - Cookie value
 * @param options - Cookie options (expires, path, domain, secure, httpOnly)
 * @returns Cookie string suitable for document.cookie
 */
export function createJSCookie(
  key: string,
  value: string,
  options: {
    expires?: string;
    path?: string;
    domain?: string;
    secure?: boolean;
    httpOnly?: boolean;
  } = {},
): string {
  return [
    encodeURIComponent(key),
    '=',
    value,
    options.expires ? `; expires=${options.expires}` : '',
    options.path ? `; path=${options.path}` : '',
    options.domain ? `; domain=${options.domain}` : '',
    options.secure ? '; secure' : '',
  ].join('');
}

/**
 * Gives the time budget of every atom.
 *
 * @param webviewAtomWaitTimeout - The `webviewAtomWaitTimeout` capability
 * @returns The capability when it is a positive number, else {@link ATOM_WAIT_TIMEOUT_MS}
 */
export function getAtomWaitTimeoutMs(webviewAtomWaitTimeout?: number): number {
  return typeof webviewAtomWaitTimeout === 'number' && webviewAtomWaitTimeout > 0
    ? webviewAtomWaitTimeout
    : ATOM_WAIT_TIMEOUT_MS;
}

/**
 * Gives the script timeout of a user script, at most the atom budget, so that no wait outlives the atom.
 *
 * @param scriptTimeoutMs - The script timeout of the session (`null`: no limit)
 * @param webviewAtomWaitTimeout - The `webviewAtomWaitTimeout` capability
 * @returns The script timeout to apply
 */
export function getScriptTimeoutMs(scriptTimeoutMs: number | null, webviewAtomWaitTimeout?: number): number {
  return Math.min(limitTimeoutMs(scriptTimeoutMs), getAtomWaitTimeoutMs(webviewAtomWaitTimeout));
}
