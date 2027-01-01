import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, it} from 'node:test';

const runner = path.resolve('scripts/ci/run-e2e-tests.mjs');
const stall = `it('stalled command', {timeout: 30}, (t) => delay(5000, undefined, {signal: t.signal}));`;

// Exercise the actual process exit status, including failures for which node:test
// reports zero failed leaf tests (e.g. a failed suite hook).
function runFixture(body: string, ci = true) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'xcuitest-e2e-'));
  try {
    writeFileSync(
      path.join(cwd, 'fixture.mjs'),
      `import {after, before, describe, it} from 'node:test';
       import {setTimeout as delay} from 'node:timers/promises';
       ${body}`,
    );
    const result = spawnSync(process.execPath, [runner, 'fixture.mjs'], {
      cwd,
      env: {CI: ci ? 'true' : ''},
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.ifError(result.error);
    return {status: result.status, output: result.stdout + result.stderr};
  } finally {
    rmSync(cwd, {force: true, recursive: true});
  }
}

describe('functional test runner', () => {
  it('respects passes, explicit skips and expected TODO failures', () => {
    const {status, output} = runFixture(`
      it('ready', () => {});
      it.skip('unsupported', () => {});
      it.todo('known issue', () => { throw new Error('expected failure'); });
    `);
    assert.equal(status, 0, output);
    assert.match(output, /ready/);
  });

  it('keeps an ordinary failure even when a later test passes', () => {
    const {status, output} = runFixture(`
      it('broken', () => { throw new Error('unexpected result'); });
      it('later success', () => {});
    `);
    assert.equal(status, 1, output);
    assert.match(output, /unexpected result/);
    assert.match(output, /later success/);
  });

  for (const ci of [true, false]) {
    it(`fails a single timeout ${ci ? 'on CI' : 'locally'}`, () => {
      const {status, output} = runFixture(stall, ci);
      assert.equal(status, 1, output);
      assert.match(output, /stalled command/);
    });
  }

  for (const hook of ['before', 'after']) {
    it(`fails when a suite's ${hook} hook throws`, () => {
      const {status, output} = runFixture(`
        describe('session', () => {
          ${hook}(() => { throw new Error('session hook failed'); });
          it('reads source', () => {});
        });
      `);
      assert.equal(status, 1, output);
      assert.match(output, /session hook failed/);
    });
  }

  it('fails a shard stopped after repeated CI timeouts', () => {
    const {status, output} = runFixture(stall.repeat(3));
    assert.equal(status, 1, output);
    assert.match(output, /3 tests timed out/);
  });
});
