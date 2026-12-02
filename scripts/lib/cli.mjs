import {parseArgs} from 'node:util';

/**
 * @typedef {Object} CliOption
 * @property {string} name Long name without dashes, e.g. `dry-run`
 * @property {string} [short] Single-letter alias, e.g. `i`
 * @property {string} description
 * @property {string} [arg] Value placeholder, e.g. `<path>`. Omit for boolean flags
 * @property {boolean} [required]
 * @property {boolean} [multiple] Option may be repeated; the result is an array
 * @property {any} [default] Used as is (not passed through `parse`) when the option is absent
 * @property {string[]} [choices]
 * @property {(value: string) => any} [parse] Coerces/validates a single raw value; throw to reject it
 */

/**
 * @typedef {Object} CliSpec
 * @property {string} name Full command name shown in usage
 * @property {string} description
 * @property {CliOption[]} [options]
 * @property {string} [version] Enables `-V, --version`
 * @property {string} [banner] Text printed before the usage in help
 * @property {string} [footer] Text printed after the options in help
 */

/**
 * @typedef {Object} CliCommandSpec
 * @property {string} description
 * @property {CliOption[]} [options]
 * @property {string} [footer]
 */

/**
 * @typedef {Omit<CliSpec, 'options'> & {commands: Record<string, CliCommandSpec>}} CliCommandsSpec
 */

const HELP_OPTION = {name: 'help', short: 'h', description: 'display help for command'};
const VERSION_OPTION = {name: 'version', short: 'V', description: 'output the version number'};

/**
 * Prints `error: <message>` to stderr and exits with code 1.
 *
 * @param {string} message
 * @returns {never}
 */
export function exitWithError(message) {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}

/**
 * Parses command line arguments according to the spec.
 * Handles `--help`/`--version`, required options, defaults, choices and value coercion.
 * Note: like `util.parseArgs`, a value starting with `-` must be given as `--option=-value`.
 *
 * @template {Record<string, any>} [T=Record<string, any>] Shape of the result, declared by the caller
 * @param {CliSpec} spec
 * @param {string[]} [argv] Arguments without the node binary and script path
 * @returns {T} Parsed values keyed by camelCased option name
 */
export function parseCli(spec, argv = process.argv.slice(2)) {
  const options = spec.options ?? [];
  exitOnMetaFlag(spec, findMetaFlags(argv));
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        // Registered so grouped short flags like `-hi value` parse; handled right below
        help: {type: 'boolean', short: 'h'},
        ...(spec.version ? {version: {type: 'boolean', short: 'V'}} : {}),
        ...Object.fromEntries(
          options.map((o) => [
            o.name,
            {
              type: o.arg ? 'string' : 'boolean',
              ...(o.short ? {short: o.short} : {}),
              ...(o.multiple ? {multiple: true} : {}),
            },
          ]),
        ),
      },
      strict: true,
      allowPositionals: false,
      tokens: true,
    });
  } catch (err) {
    return exitWithError(toMessage(err));
  }
  const {values, tokens} = parsed;
  exitOnMetaFlag(spec, values);

  /** @type {Record<string, any>} */
  const result = {};
  for (const opt of options) {
    // Every occurrence is validated, not just the last one that parseArgs keeps in `values`
    const occurrences = tokens.flatMap((t) => (t.kind === 'option' && t.name === opt.name ? [t] : []));
    if (!occurrences.length) {
      if (opt.required) {
        return exitWithError(`required option '${formatFlags(opt)}' not specified`);
      }
      if (opt.default !== undefined) {
        result[toCamelCase(opt.name)] = Array.isArray(opt.default) ? [...opt.default] : opt.default;
      }
      continue;
    }
    try {
      const coerced = opt.arg
        ? occurrences.map((t) => coerceValue(opt, /** @type {string} */ (t.value)))
        : occurrences.map(() => true);
      result[toCamelCase(opt.name)] = opt.multiple ? coerced : coerced.at(-1);
    } catch (err) {
      return exitWithError(toMessage(err));
    }
  }
  return /** @type {T} */ (result);
}

/**
 * Parses arguments for a CLI with sub-commands.
 * Prints help and exits when no command is given.
 *
 * @param {CliCommandsSpec} spec
 * @param {string[]} [argv] Arguments without the node binary and script path
 * @returns {{command: string, options: Record<string, any>}}
 */
export function parseCliCommand(spec, argv = process.argv.slice(2)) {
  const [first, ...rest] = argv;
  if (first === undefined) {
    process.stderr.write(renderHelp(spec));
    process.exit(1);
  }
  if (first.startsWith('-')) {
    exitOnMetaFlag(spec, findMetaFlags([first]));
    return exitWithError(`unknown option '${first}'`);
  }
  if (first === 'help') {
    const target = rest[0];
    if (target === undefined) {
      process.stdout.write(renderHelp(spec));
      process.exit(0);
    }
    process.stdout.write(renderHelp(getCommandSpec(spec, target)));
    process.exit(0);
  }
  return {
    command: first,
    options: parseCli(getCommandSpec(spec, first), rest),
  };
}

/**
 * @param {CliCommandsSpec} spec
 * @param {string} command
 * @returns {CliSpec}
 */
function getCommandSpec(spec, command) {
  if (!Object.hasOwn(spec.commands, command)) {
    return exitWithError(`unknown command '${command}'`);
  }
  return {...spec.commands[command], name: `${spec.name} ${command}`, version: spec.version};
}

/**
 * Detects standalone `-h`/`--help` and `-V`/`--version`, so they work regardless of
 * any other (possibly invalid) arguments.
 *
 * @param {string[]} argv
 * @returns {{help: boolean, version: boolean}}
 */
function findMetaFlags(argv) {
  const end = argv.indexOf('--');
  const args = end === -1 ? argv : argv.slice(0, end);
  return {
    help: args.includes('-h') || args.includes('--help'),
    version: args.includes('-V') || args.includes('--version'),
  };
}

/**
 * Prints help/version and exits if the respective flag is set.
 *
 * @param {CliSpec | CliCommandsSpec} spec
 * @param {{help?: unknown, version?: unknown}} flags
 */
function exitOnMetaFlag(spec, flags) {
  if (flags.help) {
    process.stdout.write(renderHelp(spec));
    process.exit(0);
  }
  if (spec.version && flags.version) {
    process.stdout.write(`${spec.version}\n`);
    process.exit(0);
  }
}

/**
 * @param {CliSpec | CliCommandsSpec} spec
 * @returns {string}
 */
function renderHelp(spec) {
  const commands = 'commands' in spec ? spec.commands : undefined;
  const options = 'options' in spec ? (spec.options ?? []) : [];
  const allOptions = [...(spec.version ? [VERSION_OPTION] : []), ...options, HELP_OPTION];

  const out = [];
  if (spec.banner) {
    out.push(spec.banner.trimEnd(), '');
  }
  out.push(`Usage: ${spec.name} [options]${commands ? ' [command]' : ''}`, '', spec.description, '');
  out.push('Options:', ...formatRows(allOptions.map((o) => [formatFlags(o, true), describe(o)])), '');
  if (commands) {
    out.push('Commands:', ...formatRows(Object.entries(commands).map(([n, c]) => [n, c.description])), '');
  }
  if (spec.footer) {
    out.push(spec.footer.trim(), '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

/**
 * @param {[string, string][]} rows
 * @returns {string[]}
 */
function formatRows(rows) {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`);
}

/**
 * @param {Partial<CliOption> & {name: string}} opt
 * @param {boolean} [withShort] Prefix with the short alias (or padding) for help listings
 * @returns {string}
 */
function formatFlags(opt, withShort = false) {
  const long = `--${opt.name}${opt.arg ? ` ${opt.arg}` : ''}`;
  return withShort ? `${opt.short ? `-${opt.short}, ` : '    '}${long}` : long;
}

/**
 * @param {Partial<CliOption> & {description: string}} opt
 * @returns {string}
 */
function describe(opt) {
  const notes = [];
  if (opt.choices) {
    notes.push(`choices: ${opt.choices.map((c) => JSON.stringify(c)).join(', ')}`);
  }
  if (opt.default !== undefined && !(Array.isArray(opt.default) && !opt.default.length)) {
    notes.push(`default: ${JSON.stringify(opt.default)}`);
  }
  return notes.length ? `${opt.description} (${notes.join(', ')})` : opt.description;
}

/**
 * @param {CliOption} opt
 * @param {string} value
 * @returns {any}
 */
function coerceValue(opt, value) {
  if (opt.choices && !opt.choices.includes(value)) {
    throw new Error(
      `option '${formatFlags(opt)}' argument '${value}' is invalid. ` +
        `Allowed choices are ${opt.choices.join(', ')}.`,
    );
  }
  return opt.parse ? opt.parse(value) : value;
}

/**
 * @param {string} name
 * @returns {string}
 */
function toCamelCase(name) {
  return name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
}

/**
 * @param {unknown} err
 * @returns {string}
 */
function toMessage(err) {
  return err instanceof Error ? err.message : String(err);
}
