import assert from 'node:assert/strict';
import path from 'node:path';
import {describe, it} from 'node:test';
import {pathToFileURL} from 'node:url';

const {DEFAULT_WEIGHT, parseShard, planShards, weightKey} = await import(
  pathToFileURL(path.resolve('scripts/ci/shards.mjs')).href
);

describe('scripts/ci/shards', function () {
  describe('weightKey', function () {
    it('maps built and source spec paths to the same key', function () {
      assert.equal(weightKey('./build/test/functional/web/a-e2e.spec.js'), 'test/functional/web/a-e2e.spec');
      assert.equal(weightKey('test/functional/web/a-e2e.spec.ts'), 'test/functional/web/a-e2e.spec');
    });
  });

  describe('parseShard', function () {
    it('parses a valid selector', function () {
      assert.deepEqual(parseShard('2/4'), {index: 2, count: 4});
    });
    it('rejects malformed or out of range selectors', function () {
      for (const bad of ['', '0/4', '5/4', '1', 'a/b', '1/0']) {
        assert.throws(() => parseShard(bad), /Invalid shard/, bad);
      }
    });
  });

  describe('planShards', function () {
    const weights = {'test/a.spec': 9, 'test/b.spec': 8, 'test/c.spec': 4, 'test/d.spec': 4, 'test/e.spec': 1};
    const files = Object.keys(weights).map((k) => `build/${k}.js`);

    it('covers every file exactly once', function () {
      const plan = planShards(files, weights, 3);
      assert.deepEqual(plan.flatMap((s: any) => s.files).sort(), [...files].sort());
    });
    it('balances the weight across shards', function () {
      const plan = planShards(files, weights, 3);
      assert.deepEqual(
        plan.map((s: any) => s.weight).sort((x: number, y: number) => y - x),
        [9, 9, 8],
      );
    });
    it('is deterministic regardless of input order', function () {
      assert.deepEqual(planShards(files, weights, 3), planShards([...files].reverse(), weights, 3));
    });
    it('gives specs without a recorded weight the default weight', function () {
      const [shard] = planShards(['build/test/new.spec.js'], weights, 1);
      assert.equal(shard.weight, DEFAULT_WEIGHT);
    });
    it('returns empty shards when there are more shards than files', function () {
      const plan = planShards(files.slice(0, 1), weights, 3);
      assert.deepEqual(plan.map((s: any) => s.files.length).sort(), [0, 0, 1]);
    });
  });
});
