import assert from 'node:assert/strict';
import path from 'node:path';
import {it} from 'node:test';

import {coverageTable} from '../../scripts/ci/unit-coverage.js';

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
  const report = coverageTable([
    file('lib/driver.ts', 90, 45),
    file('lib/commands/session.ts', 10, 10),
    file('build/lib/driver.js', 90, 90),
    file('test/unit/driver.spec.ts', 10, 10),
  ]);
  assert.ok(report.includes('| Line | 55 | 100 | 55.00% |'));
  assert.ok(report.includes('| Branch | 2 | 4 | 50.00% |'));
  assert.ok(report.includes('| Function | 0 | 0 | n/a |'));
});

it('rejects a coverage report with no mapped driver sources', () => {
  assert.throws(() => coverageTable([file('build/lib/driver.js', 1, 1)]), /No driver sources/);
});
