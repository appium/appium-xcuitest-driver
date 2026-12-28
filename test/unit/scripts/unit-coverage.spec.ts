import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach, beforeEach, describe, it} from 'node:test';
import type {TestEvent} from 'node:test/reporters';

import report, {coverageTable} from '../../../scripts/ci/unit-coverage.js';

function file(name: string, lines: number, covered: number) {
  return {
    path: path.resolve(name),
    totalLineCount: lines,
    coveredLineCount: covered,
    totalBranchCount: 2,
    coveredBranchCount: 1,
    totalFunctionCount: 0,
    coveredFunctionCount: 0,
    coveredLinePercent: (100 * covered) / lines,
    coveredBranchPercent: 50,
    coveredFunctionPercent: 100,
    lines: [],
    branches: [],
    functions: [],
  };
}

it('weights coverage by count and excludes tests and generated copies of the driver', () => {
  const table = coverageTable([
    file('lib/driver.ts', 90, 45),
    file('lib/commands/session.ts', 10, 10),
    file('build/lib/driver.js', 90, 90),
    file('test/unit/driver.spec.ts', 10, 10),
  ]);
  assert.ok(table.includes('| Line | 55 | 100 | 55.00% |'));
  assert.ok(table.includes('| Branch | 2 | 4 | 50.00% |'));
  assert.ok(table.includes('| Function | 0 | 0 | n/a |'));
});

it('rejects a coverage report with no mapped driver sources', () => {
  assert.throws(() => coverageTable([file('build/lib/driver.js', 1, 1)]), /No driver sources/);
});

describe('report', () => {
  const originalSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  let dir: string;
  let summaryPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'unit-coverage-'));
    summaryPath = path.join(dir, 'summary.md');
    await writeFile(summaryPath, 'earlier step\n');
    process.env.GITHUB_STEP_SUMMARY = summaryPath;
  });

  afterEach(async () => {
    if (originalSummaryPath === undefined) {
      delete process.env.GITHUB_STEP_SUMMARY;
    } else {
      process.env.GITHUB_STEP_SUMMARY = originalSummaryPath;
    }
    await rm(dir, {recursive: true, force: true});
  });

  const passed = (name: string) =>
    ({type: 'test:pass', data: {name, nesting: 0, testNumber: 1, details: {duration_ms: 1}}}) as unknown as TestEvent;
  const coverage = {
    type: 'test:coverage',
    data: {nesting: 0, summary: {files: [file('lib/driver.ts', 10, 5)]}},
  } as unknown as TestEvent;

  async function run(...events: TestEvent[]): Promise<string> {
    async function* source() {
      yield* events;
    }
    let output = '';
    for await (const chunk of report(source())) {
      output += chunk;
    }
    return output;
  }

  it('prints the summary after all test results and appends it to the step summary', async () => {
    const table = coverageTable([file('lib/driver.ts', 10, 5)]);
    // The coverage event comes before the last result to check that the order of events does not matter
    const output = await run(passed('first test'), coverage, passed('last test'));
    assert.ok(output.includes('first test'));
    assert.ok(output.includes('last test'));
    assert.ok(output.endsWith(table));
    assert.equal(output.split('Unit test coverage').length, 2);
    assert.equal(await readFile(summaryPath, 'utf8'), `earlier step\n${table}`);
  });

  it('prints failing tests before it reports that no driver sources were mapped', async () => {
    async function* source() {
      yield {
        type: 'test:fail',
        data: {
          name: 'broken test',
          nesting: 0,
          testNumber: 1,
          details: {duration_ms: 1, error: new Error('the assertion message')},
        },
      } as unknown as TestEvent;
      yield {type: 'test:coverage', data: {nesting: 0, summary: {files: []}}} as unknown as TestEvent;
    }
    let output = '';
    await assert.rejects(async () => {
      for await (const chunk of report(source())) {
        output += chunk;
      }
    }, /No driver sources/);
    assert.match(output, /failing tests:[^]*broken test[^]*the assertion message/);
    assert.equal(await readFile(summaryPath, 'utf8'), 'earlier step\n');
  });

  it('fails without writing a step summary when there is no coverage event', async () => {
    await assert.rejects(run(passed('only test')), /Missing node:test coverage report/);
    assert.equal(await readFile(summaryPath, 'utf8'), 'earlier step\n');
  });
});
