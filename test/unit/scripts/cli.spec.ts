import assert from 'node:assert/strict';
import path from 'node:path';
import {afterEach, beforeEach, describe, it} from 'node:test';
import {pathToFileURL} from 'node:url';

import sinon from 'sinon';

const {parseCli, parseCliCommand} = await import(pathToFileURL(path.resolve('scripts/lib/cli.mjs')).href);

class ExitError extends Error {
  constructor(readonly code: number | undefined) {
    super(`exit ${code}`);
  }
}

describe('scripts/lib/cli', () => {
  let stdout: string[];
  let stderr: string[];

  beforeEach(() => {
    stdout = [];
    stderr = [];
    sinon.stub(process.stdout, 'write').callsFake((chunk: any) => (stdout.push(String(chunk)), true));
    sinon.stub(process.stderr, 'write').callsFake((chunk: any) => (stderr.push(String(chunk)), true));
    sinon.stub(process, 'exit').callsFake(((code?: number) => {
      throw new ExitError(code);
    }) as any);
  });
  afterEach(() => sinon.restore());

  const spec = {
    name: 'tool',
    description: 'A tool',
    options: [
      {name: 'outdir', short: 'o', arg: '<path>', required: true, description: 'Output dir'},
      {name: 'dry-run', description: 'Do not write', default: false},
      {name: 'udid', arg: '<udid>', multiple: true, description: 'Device'},
      {name: 'port', arg: '<port>', description: 'Port', parse: (v: string) => Number(v)},
      {name: 'conn', arg: '<type>', description: 'Connection', choices: ['all', 'wired'], default: 'all'},
      {name: 'tags', arg: '<tag>', multiple: true, description: 'Tags', default: []},
      {name: 'verbose', short: 'v', multiple: true, description: 'Verbosity'},
    ],
  };

  describe('parseCli', () => {
    it('parses long, short and inline values and camelCases names', () => {
      const res = parseCli(spec, ['-o', 'out', '--dry-run', '--port=42', '--conn', 'wired']);
      assert.deepEqual(res, {outdir: 'out', dryRun: true, port: 42, conn: 'wired', tags: []});
    });

    it('applies defaults and leaves absent options undefined', () => {
      const res = parseCli(spec, ['--outdir', 'x']);
      assert.equal(res.dryRun, false);
      assert.equal(res.conn, 'all');
      assert.equal(res.port, undefined);
      assert.equal(res.udid, undefined);
    });

    it('does not share default arrays between calls', () => {
      parseCli(spec, ['--outdir', 'x']).tags.push('a');
      assert.deepEqual(parseCli(spec, ['--outdir', 'x']).tags, []);
    });

    it('validates every occurrence of a repeated single-valued option and keeps the last one', () => {
      assert.equal(parseCli(spec, ['--outdir', 'a', '--outdir', 'b']).outdir, 'b');
      assert.throws(
        () => parseCli(spec, ['--outdir', 'x', '--conn', 'typo', '--conn', 'wired']),
        (err: ExitError) => err.code === 1,
      );
      assert.match(stderr.join(''), /Allowed choices are all, wired/);
    });

    it('keeps every occurrence of a repeated boolean flag', () => {
      assert.deepEqual(parseCli(spec, ['--outdir', 'x', '-vv']).verbose, [true, true]);
      assert.deepEqual(parseCli(spec, ['--outdir', 'x', '-v']).verbose, [true]);
    });

    it('collects repeated options', () => {
      const res = parseCli(spec, ['--outdir', 'x', '--udid', 'a', '--udid', 'b']);
      assert.deepEqual(res.udid, ['a', 'b']);
    });

    for (const [title, argv, message] of [
      ['a missing required option', [], "required option '--outdir <path>' not specified"],
      ['an unknown option', ['--outdir', 'x', '--nope'], "Unknown option '--nope'"],
      ['a positional argument', ['--outdir', 'x', 'stray'], 'Unexpected argument'],
      ['a missing option value', ['--outdir'], "Option '-o, --outdir <value>' argument missing"],
      ['a value outside of choices', ['--outdir', 'x', '--conn', 'bad'], 'Allowed choices are all, wired'],
    ] as const) {
      it(`exits with an error on ${title}`, () => {
        assert.throws(
          () => parseCli(spec, [...argv]),
          (err: ExitError) => err.code === 1,
        );
        assert.match(stderr.join(''), new RegExp(`^error: .*${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
      });
    }

    it('reports errors thrown by value parsers', () => {
      const failing = {
        ...spec,
        options: [
          {
            name: 'port',
            arg: '<port>',
            description: 'Port',
            parse: () => {
              throw new Error('Invalid port: x');
            },
          },
        ],
      };
      assert.throws(
        () => parseCli(failing, ['--port', 'x']),
        (err: ExitError) => err.code === 1,
      );
      assert.equal(stderr.join(''), 'error: Invalid port: x\n');
    });

    it('prints generated help and exits with 0', () => {
      assert.throws(
        () => parseCli({...spec, banner: 'BANNER', footer: 'EXAMPLES: foo'}, ['--help']),
        (err: ExitError) => err.code === 0,
      );
      const help = stdout.join('');
      assert.match(help, /^BANNER\n\nUsage: tool \[options\]\n\nA tool\n/);
      assert.match(help, /-o, --outdir <path> {2}Output dir/);
      assert.match(help, /--dry-run {2,}Do not write \(default: false\)/);
      assert.match(help, /--conn <type> {2,}Connection \(choices: "all", "wired", default: "all"\)/);
      assert.match(help, /-h, --help {2,}display help for command/);
      assert.match(help, /EXAMPLES: foo\n$/);
    });

    it('prints help for grouped short flags', () => {
      assert.throws(
        () => parseCli(spec, ['-ho', 'out']),
        (err: ExitError) => err.code === 0,
      );
      assert.match(stdout.join(''), /^Usage: tool/);
    });

    it('prints the version', () => {
      assert.throws(
        () => parseCli({...spec, version: '1.2.3'}, ['-V']),
        (err: ExitError) => err.code === 0,
      );
      assert.equal(stdout.join(''), '1.2.3\n');
    });
  });

  describe('parseCliCommand', () => {
    const cmdSpec = {
      name: 'tool',
      description: 'A tool',
      version: '1.0.0',
      commands: {
        mount: {
          description: 'Mount it',
          options: [{name: 'image', short: 'i', arg: '<path>', required: true, description: 'Image'}],
        },
        unmount: {
          description: 'Unmount it',
          options: [{name: 'mount-path', arg: '<path>', description: 'Path', default: '/x'}],
        },
      },
    };

    it('dispatches to the sub-command and parses its options', () => {
      assert.deepEqual(parseCliCommand(cmdSpec, ['mount', '-i', 'a.dmg']), {
        command: 'mount',
        options: {image: 'a.dmg'},
      });
      assert.deepEqual(parseCliCommand(cmdSpec, ['unmount']), {command: 'unmount', options: {mountPath: '/x'}});
    });

    it('exits with an error on an unknown command', () => {
      assert.throws(
        () => parseCliCommand(cmdSpec, ['nope']),
        (err: ExitError) => err.code === 1,
      );
      assert.equal(stderr.join(''), "error: unknown command 'nope'\n");
    });

    it('prints help with commands to stderr and exits with 1 when no command is given', () => {
      assert.throws(
        () => parseCliCommand(cmdSpec, []),
        (err: ExitError) => err.code === 1,
      );
      assert.match(
        stderr.join(''),
        /Usage: tool \[options\] \[command\][\s\S]*Commands:\n {2}mount {4}Mount it\n {2}unmount {2}Unmount it/,
      );
    });

    it('scopes sub-command errors and help to that command', () => {
      assert.throws(
        () => parseCliCommand(cmdSpec, ['mount']),
        (err: ExitError) => err.code === 1,
      );
      assert.match(stderr.join(''), /required option '--image <path>' not specified/);
      assert.throws(
        () => parseCliCommand(cmdSpec, ['mount', '--help']),
        (err: ExitError) => err.code === 0,
      );
      assert.match(stdout.join(''), /Usage: tool mount \[options\]/);
    });

    it('prints the version when given after a sub-command', () => {
      assert.throws(
        () => parseCliCommand(cmdSpec, ['mount', '--version']),
        (err: ExitError) => err.code === 0,
      );
      assert.equal(stdout.join(''), '1.0.0\n');
    });

    it('prints the version', () => {
      assert.throws(
        () => parseCliCommand(cmdSpec, ['--version']),
        (err: ExitError) => err.code === 0,
      );
      assert.equal(stdout.join(''), '1.0.0\n');
    });
  });
});
