import {appendFile} from 'node:fs/promises';
import path from 'node:path';
import {Readable} from 'node:stream';
import {spec, type TestEvent} from 'node:test/reporters';

type Coverage = Extract<TestEvent, {type: 'test:coverage'}>['data']['summary'];

/**
 * Builds a Markdown table with line, branch and function coverage of the driver sources.
 *
 * Totals are weighted by count. Only TypeScript files under `lib/` that the tests loaded are included.
 *
 * @param files - Per-file coverage from the `test:coverage` event
 * @throws {Error} If no driver source is present, which means that source mapping did not work
 */
export function coverageTable(files: Coverage['files']): string {
  // Module mocks can produce multiple generated build/lib/*.js entries alongside
  // the source-mapped TypeScript. Count only the original driver sources.
  const root = path.resolve('lib') + path.sep;
  const sources = files.filter(({path: file}) => file.startsWith(root) && file.endsWith('.ts'));
  if (!sources.length) {
    throw new Error('No driver sources found in unit test coverage');
  }
  const rows = ['Line', 'Branch', 'Function'] as const;
  return [
    `### Unit test coverage (${sources.length} loaded driver sources)`,
    '',
    '| Metric | Covered | Total | Coverage |',
    '| --- | ---: | ---: | ---: |',
    ...rows.map((metric) => {
      const covered = sources.reduce((sum, file) => sum + file[`covered${metric}Count`], 0);
      const total = sources.reduce((sum, file) => sum + file[`total${metric}Count`], 0);
      const percent = total ? `${((100 * covered) / total).toFixed(2)}%` : 'n/a';
      return `| ${metric} | ${covered} | ${total} | ${percent} |`;
    }),
    '',
  ].join('\n');
}

/**
 * Custom `node:test` reporter: the regular spec output followed by the coverage table.
 *
 * The `test:coverage` event is not forwarded to the spec reporter, which would print its own per-file
 * table. The summary is also appended to the file in `GITHUB_STEP_SUMMARY`, if that is set.
 *
 * @param events - Events of the test run
 * @throws {Error} If the run ends without coverage of driver sources, so that missing coverage fails the job
 */
export default async function* report(events: AsyncIterable<TestEvent>) {
  let files: Coverage['files'] | undefined;
  async function* results() {
    for await (const event of events) {
      if (event.type === 'test:coverage') {
        files = event.data.summary.files;
      } else {
        yield event;
      }
    }
  }

  yield* Readable.from(results()).compose(new spec());
  if (!files) {
    throw new Error('Missing node:test coverage report');
  }
  // This can throw, so build the table only after the spec reporter has printed any failing tests.
  const summary = coverageTable(files);
  yield summary;
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  }
}
