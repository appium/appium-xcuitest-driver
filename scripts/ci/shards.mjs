import path from 'node:path';

// Fallback weight (minutes) for specs missing from e2e-weights.json, so a new spec still gets run.
export const DEFAULT_WEIGHT = 2;

/**
 * Normalizes a spec path to its weights key, e.g. `build/test/functional/web/x-e2e.spec.js`
 * -> `test/functional/web/x-e2e.spec`.
 * @param {string} file
 * @returns {string}
 */
export function weightKey(file) {
  return path.posix
    .normalize(file.split(path.sep).join('/'))
    .replace(/^(\.\/)?build\//, '')
    .replace(/\.(js|ts)$/, '');
}

/**
 * Greedy longest-processing-time packing of spec files into `count` shards of roughly equal weight.
 * Deterministic: ties are broken by file name, so every shard computes the same plan.
 * @param {string[]} files
 * @param {Record<string, number>} weights minutes per spec, keyed by {@link weightKey}
 * @param {number} count
 * @returns {{files: string[], weight: number}[]}
 */
export function planShards(files, weights, count) {
  const shards = Array.from({length: count}, () => ({files: /** @type {string[]} */ ([]), weight: 0}));
  const weighted = files
    .map((file) => ({file, weight: weights[weightKey(file)] ?? DEFAULT_WEIGHT}))
    .sort((a, b) => b.weight - a.weight || a.file.localeCompare(b.file));
  for (const {file, weight} of weighted) {
    const lightest = shards.reduce((min, s) => (s.weight < min.weight ? s : min));
    lightest.files.push(file);
    lightest.weight += weight;
  }
  for (const shard of shards) {
    shard.files.sort();
  }
  return shards;
}

/**
 * Parses a 1-based `i/N` shard selector.
 * @param {string} spec
 * @returns {{index: number, count: number}}
 */
export function parseShard(spec) {
  const match = /^(\d+)\/(\d+)$/.exec(spec);
  const index = match ? Number(match[1]) : NaN;
  const count = match ? Number(match[2]) : NaN;
  if (!(count >= 1 && index >= 1 && index <= count)) {
    throw new Error(`Invalid shard '${spec}', expected i/N with 1 <= i <= N`);
  }
  return {index, count};
}
