import type {StringRecord} from '@appium/types';
import {errors} from 'appium/driver.js';
import {fs} from 'appium/support.js';

import {log} from '../../logger.js';

/** Assert the presence of particular keys in the given object. */
export function requireArgs(argNames: string | string[], opts: StringRecord<any> = {}): StringRecord<any> {
  for (const argName of Array.isArray(argNames) ? argNames : [argNames]) {
    if (!Object.hasOwn(opts, argName)) {
      throw new errors.InvalidArgumentError(`'${argName}' argument must be provided`);
    }
  }
  return opts;
}

/** Ensures application path exists before attempting installation. */
export async function checkAppPresent(app: string): Promise<void> {
  log.debug(`Checking whether app '${app}' is actually present on file system`);
  if (!(await fs.exists(app))) {
    throw log.errorWithException(`Could not find app at '${app}'`);
  }
  log.debug('App is present');
}
