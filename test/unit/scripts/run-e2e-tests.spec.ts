import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {describe, it} from 'node:test';

const runner = path.resolve('scripts/ci/run-e2e-tests.mjs');

async function runOnCI(body: string) {
  const dir = await mkdtemp(path.join(tmpdir(), 'e2e-runner-'));
  try {
    const source = `import {after, before, describe, it} from 'node:test';\n${body}`;
    await writeFile(path.join(dir, 'test.mjs'), source);
    const result = spawnSync(process.execPath, [runner, 'test.mjs'], {
      cwd: dir,
      env: {...process.env, CI: 'true', NODE_TEST_CONTEXT: undefined},
      encoding: 'utf8',
      timeout: 15_000,
    });
    assert.ifError(result.error);
    return result;
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}

describe('scripts/ci/run-e2e-tests', function () {
  it('allows passing, skipped and todo tests', async function () {
    const {status, stdout} = await runOnCI(`
      it('runs', () => {});
      it.skip('skipped', () => {});
      it.todo('pending', () => { throw new Error('pending'); });
    `);
    assert.equal(status, 0, stdout);
  });

  for (const hook of ['before', 'after']) {
    it(`fails the job when a suite's ${hook} hook throws`, async function () {
      const {status, stdout} = await runOnCI(`
        describe('suite', () => {
          ${hook}(() => { throw new Error('broken fixture'); });
          it('test', () => {});
        });
      `);
      assert.match(stdout, /broken fixture/);
      assert.equal(status, 1);
    });
  }

  it('fails the job even if only one test times out', async function () {
    const {status, stdout} = await runOnCI(`
      it('slow', {timeout: 20}, () => new Promise(resolve => setTimeout(resolve, 500)));
      it('next', () => {});
    `);
    assert.match(stdout, /next/);
    assert.equal(status, 1);
  });
});
