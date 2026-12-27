/* eslint-disable no-console */
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {run} from 'node:test';
import {spec} from 'node:test/reporters';
import {parseArgs} from 'node:util';

import {parseShard, planShards} from './shards.mjs';

const IS_CI = Boolean(process.env.CI);
// With preinstalled WDA, initSession can issue two five-minute session requests.
// Leave a minute for app preparation in the same hook or test.
const TEST_TIMEOUT_MS = (IS_CI && process.env.PREBUILT_WDA_PATH ? 11 : 5) * 60 * 1000;
const MAX_CI_TIMEOUTS = 3;

/**
 * Minimal recursive glob resolver supporting `*` (any characters within a single path segment) and
 * `**` (zero or more path segments) - the only two constructs the npm e2e-test scripts use.
 * @param {string} pattern
 * @returns {string[]}
 */
function globSync(pattern) {
  let normalized = pattern;
  let root = '.';
  if (normalized.startsWith('/')) {
    root = '/';
    normalized = normalized.slice(1);
  } else if (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  const segments = normalized.split('/').filter(Boolean);

  /**
   * @param {string} name
   * @param {string} segment
   * @returns {boolean}
   */
  const matchesSegment = (name, segment) =>
    new RegExp(`^${segment.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(name);

  /**
   * @param {string} dir
   * @param {number} segIndex
   * @returns {string[]}
   */
  const walk = (dir, segIndex) => {
    if (segIndex === segments.length) {
      return [];
    }
    const segment = segments[segIndex];
    const isLast = segIndex === segments.length - 1;
    let entries;
    try {
      entries = readdirSync(dir, {withFileTypes: true});
    } catch {
      return [];
    }
    const results = [];
    for (const entry of entries) {
      const entryPath = path.join(dir, entry.name);
      if (segment === '**') {
        if (entry.isDirectory()) {
          results.push(...walk(entryPath, segIndex));
        }
      } else if (matchesSegment(entry.name, segment)) {
        if (isLast) {
          if (entry.isFile()) {
            results.push(entryPath);
          }
        } else if (entry.isDirectory()) {
          results.push(...walk(entryPath, segIndex + 1));
        }
      }
    }
    if (segment === '**') {
      // `**` also matches zero directories
      results.push(...walk(dir, segIndex + 1));
    }
    return results;
  };

  return [...new Set(walk(root, 0))].sort();
}

const {values, positionals} = parseArgs({
  allowPositionals: true,
  options: {shard: {type: 'string'}},
});
if (positionals.length === 0) {
  console.error('Usage: run-e2e-tests.mjs <glob pattern>... [--shard i/N]');
  process.exitCode = 1;
} else {
  let files = [...new Set(positionals.flatMap(globSync))].sort();
  if (files.length === 0) {
    console.error(`No test files matched pattern(s): ${positionals.join(' ')}`);
    process.exitCode = 1;
  } else {
    if (values.shard) {
      // Specs are packed by their typical duration (see e2e-weights.json) so all shards finish together
      let shard;
      try {
        shard = parseShard(values.shard);
      } catch (e) {
        console.error(/** @type {Error} */ (e).message);
        process.exit(1);
      }
      const {index, count} = shard;
      const weights = JSON.parse(readFileSync(new URL('./e2e-weights.json', import.meta.url), 'utf8'));
      files = planShards(files, weights, count)[index - 1].files;
      console.log(`Shard ${index}/${count}:\n  ${files.join('\n  ')}`);
    }
    const abortController = new AbortController();
    const stream = run({
      files,
      concurrency: 1,
      timeout: TEST_TIMEOUT_MS,
      forceExit: true,
      signal: abortController.signal,
    });

    let ciTimeouts = 0;
    stream.on('test:fail', ({details, todo}) => {
      if (todo) {
        return;
      }
      // A failed suite hook can cancel every test or fail after all tests have passed.
      process.exitCode = 1;
      // Node reports a hook timeout as hookFailed with a string cause. Its cancelled children
      // are separate failures, but only the hook itself counts towards the limit.
      const error = /** @type {any} */ (details?.error);
      const timedOut =
        error?.failureType === 'testTimeoutFailure' ||
        (error?.failureType === 'hookFailed' &&
          typeof error.cause === 'string' &&
          /^test timed out after \d+ms$/.test(error.cause));
      if (IS_CI && timedOut && ++ciTimeouts === MAX_CI_TIMEOUTS) {
        console.error(`::error::${MAX_CI_TIMEOUTS} tests or hooks timed out, stopping the rest of the shard`);
        abortController.abort();
      }
    });

    stream.compose(spec).pipe(process.stdout);
  }
}
