import {appendFileSync} from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {spec, type TestEvent} from 'node:test/reporters';

type Coverage = Extract<TestEvent, {type: 'test:coverage'}>['data']['summary'];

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

export default async function* report(events: AsyncIterable<TestEvent>) {
  let summary: string | undefined;
  async function* results() {
    for await (const event of events) {
      if (event.type === 'test:coverage') {
        summary = coverageTable(event.data.summary.files);
      } else {
        yield event;
      }
    }
  }

  yield* Readable.from(results()).compose(new spec());
  if (!summary) {
    throw new Error('Missing node:test coverage report');
  }
  yield summary;
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  }
}
