import type {AppiumLogger, DriverCaps, DriverHelpers} from '@appium/types';
import {errors} from 'appium/driver.js';
import {util} from 'appium/support.js';

import {isPlainObject} from '../utils/index.js';
import type {XCUITestDriverConstraints} from './constraints.js';

/** Key of the fallback entry in the normalized `commandTimeouts` map */
export const DEFAULT_TIMEOUT_KEY = 'default';

type ValidationLogger = Pick<AppiumLogger, 'info' | 'warn' | 'errorWithException'>;
type CapsArrayParser = Pick<DriverHelpers, 'parseCapsArray'>;

/**
 * Runs the session capability checks that the constraints cannot express.
 *
 * Normalizes `processArguments`, `commandTimeouts` and the webview bundle id lists in place.
 *
 * @param caps - The selected capabilities, without vendor prefixes
 * @param log - Logger that receives the messages and errors
 * @param helpers - Parser of the capabilities that accept a list
 * @throws {errors.InvalidArgumentError} If `otherApps` is not a string or an array of strings
 * @throws {Error} If another capability value or combination is invalid
 */
export function validateSessionCapabilities(
  caps: DriverCaps<XCUITestDriverConstraints>,
  log: ValidationLogger,
  helpers: CapsArrayParser,
): void {
  logCapabilityHints(caps, log);

  // `processArguments` should be JSON string or an object with arguments and/ environment details
  if (caps.processArguments) {
    caps.processArguments = parseProcessArguments(caps.processArguments, log);
  }

  // there is no point in having `keychainPath` without `keychainPassword`
  if ((caps.keychainPath && !caps.keychainPassword) || (!caps.keychainPath && caps.keychainPassword)) {
    throw log.errorWithException(`If 'keychainPath' is set, 'keychainPassword' must also be set (and vice versa).`);
  }

  if (caps.commandTimeouts) {
    caps.commandTimeouts = normalizeCommandTimeouts(
      caps.commandTimeouts as string | number | Record<string, number>,
      log,
    );
  }

  if (typeof caps.webDriverAgentUrl === 'string') {
    validateWebDriverAgentUrl(caps.webDriverAgentUrl, log);
  }

  validateBrowserName(caps, log);

  if (caps.permissions) {
    validatePermissions(caps.permissions, log);
  }

  if (caps.platformVersion && !util.coerceVersion(caps.platformVersion, false)) {
    throw log.errorWithException(
      `'platformVersion' must be a valid version number. ` + `'${caps.platformVersion}' is given instead.`,
    );
  }

  if (caps.otherApps != null) {
    parseOtherApps(helpers, caps.otherApps);
  }

  parseWebviewBundleIds(caps, helpers);
}

/** Parse and validate otherApps without changing the capability returned to the client. */
export function parseOtherApps(helpers: CapsArrayParser, value: unknown): string[] {
  if (typeof value !== 'string' && !Array.isArray(value)) {
    throw new errors.InvalidArgumentError("'otherApps' must be a string or an array of strings");
  }
  let apps: string[];
  try {
    apps = helpers.parseCapsArray(value);
  } catch (err) {
    throw new errors.InvalidArgumentError(`Could not parse 'otherApps': ${(err as Error).message}`);
  }
  if (apps.some((app) => typeof app !== 'string')) {
    throw new errors.InvalidArgumentError("All items in 'otherApps' must be strings");
  }
  return apps;
}

function logCapabilityHints(caps: DriverCaps<XCUITestDriverConstraints>, log: ValidationLogger): void {
  // make sure that the capabilities have one of `app` or `bundleId`
  if (String(caps.browserName).toLowerCase() !== 'safari' && !caps.app && !caps.bundleId) {
    log.info(
      'The desired capabilities include neither an app nor a bundleId. ' +
        'WebDriverAgent will be started without the default app',
    );
  }

  if (!util.coerceVersion(String(caps.platformVersion), false)) {
    log.warn(
      `'platformVersion' capability ('${caps.platformVersion}') is not a valid version number. ` +
        `Consider fixing it or be ready to experience an inconsistent driver behavior.`,
    );
  }
}

function parseWebviewBundleIds(caps: DriverCaps<XCUITestDriverConstraints>, helpers: CapsArrayParser): void {
  // additionalWebviewBundleIds is an array, JSON array, or string
  if (caps.additionalWebviewBundleIds) {
    caps.additionalWebviewBundleIds = helpers.parseCapsArray(caps.additionalWebviewBundleIds as string | string[]);
  }

  // ignoredWebviewBundleIds is an array, JSON array, or string
  if (caps.ignoredWebviewBundleIds) {
    caps.ignoredWebviewBundleIds = helpers.parseCapsArray(caps.ignoredWebviewBundleIds as string | string[]);
  }
}

/** Returns `processArguments` as an object, parsing it if it is a JSON string */
function parseProcessArguments(value: unknown, log: ValidationLogger): unknown {
  const verify = (processArguments: {args: string[]; env: Record<string, string>}) => {
    const {args, env} = processArguments;
    if (args != null && !Array.isArray(args)) {
      throw log.errorWithException('processArguments.args must be an array of strings');
    }
    if (env != null && !isPlainObject(env)) {
      throw log.errorWithException('processArguments.env must be an object <key,value> pair {a:b, c:d}');
    }
  };

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      verify(parsed);
      return parsed;
    } catch (err) {
      throw log.errorWithException(
        `processArguments must be a JSON format or an object with format {args : [], env : {a:b, c:d}}. ` +
          `Both environment and argument can be null. Error: ${String(err)}`,
      );
    }
  }
  if (!isPlainObject(value)) {
    throw log.errorWithException(
      `'processArguments must be an object, or a string JSON object with format {args : [], env : {a:b, c:d}}. ` +
        `Both environment and argument can be null.`,
    );
  }
  verify(value as {args: string[]; env: Record<string, string>});
  return value;
}

/** Normalizes command timeout capability into a validated milliseconds map. */
function normalizeCommandTimeouts(
  value: string | number | Record<string, number>,
  log: ValidationLogger,
): Record<string, number> {
  // Clients may send the single timeout as a JSON number instead of a string
  if (typeof value === 'number') {
    value = String(value);
  }
  // The value is normalized already
  if (typeof value !== 'string') {
    return value;
  }

  let result: Record<string, number> = {};
  // Use as default timeout for all commands if a single integer value is provided
  if (!isNaN(Number(value))) {
    result[DEFAULT_TIMEOUT_KEY] = Number.parseInt(String(value), 10);
    return result;
  }

  // JSON object has been provided. Let's parse it
  try {
    result = JSON.parse(value);
    if (!isPlainObject(result)) {
      throw new Error();
    }
  } catch {
    throw log.errorWithException(
      `"commandTimeouts" capability should be a valid JSON object. "${value}" was given instead`,
    );
  }
  for (const [cmd, timeout] of Object.entries(result)) {
    if (!Number.isInteger(timeout) || timeout <= 0) {
      throw log.errorWithException(
        `The timeout for "${cmd}" should be a valid natural number of milliseconds. "${timeout}" was given instead`,
      );
    }
  }
  return result;
}

function validateWebDriverAgentUrl(url: string, log: ValidationLogger): void {
  try {
    new URL(url);
  } catch {
    throw log.errorWithException(
      `'webDriverAgentUrl' capability is expected to contain a valid WebDriverAgent server URL. ` +
        `'${url}' is given instead`,
    );
  }
}

function validateBrowserName(caps: DriverCaps<XCUITestDriverConstraints>, log: ValidationLogger): void {
  if (!caps.browserName) {
    return;
  }
  if (caps.bundleId) {
    throw log.errorWithException(`'browserName' cannot be set together with 'bundleId' capability`);
  }
  // warn if the capabilities have both `app` and `browser, although this
  // is common with selenium grid
  if (caps.app) {
    log.warn(`The capabilities should generally not include both an 'app' and a 'browserName'`);
  }
}

function validatePermissions(permissions: string, log: ValidationLogger): void {
  try {
    for (const [bundleId, perms] of Object.entries(JSON.parse(permissions))) {
      if (typeof bundleId !== 'string') {
        throw new Error(`'${JSON.stringify(bundleId)}' must be a string`);
      }
      if (!isPlainObject(perms)) {
        throw new Error(`'${JSON.stringify(perms)}' must be a JSON object`);
      }
    }
  } catch (e) {
    throw log.errorWithException(
      `'${permissions}' is expected to be a valid object with format ` +
        `{"<bundleId1>": {"<serviceName1>": "<serviceStatus1>", ...}, ...}. Original error: ${(e as Error).message}`,
    );
  }
}
