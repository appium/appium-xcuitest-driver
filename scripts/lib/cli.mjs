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
 *
 * @param {CliSpec} spec
 * @param {string[]} [argv] Arguments without the node binary and script path
 * @returns {Record<string, any>} Parsed values keyed by camelCased option name
 */
export function parseCli(spec, argv = process.argv.slice(2)) {
  const options = spec.options ?? [];
  /** @type {Record<string, any>} */
  let values;
  try {
    ({values} = parseArgs({
      args: argv,
      options: {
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
    }));
  } catch (err) {
    return exitWithError(toMessage(err));
  }

  if (values.help) {
    process.stdout.write(renderHelp(spec));
    process.exit(0);
  }
  if (values.version) {
    process.stdout.write(`${spec.version}\n`);
    process.exit(0);
  }

  /** @type {Record<string, any>} */
  const result = {};
  for (const opt of options) {
    const raw = values[opt.name];
    if (raw === undefined) {
      if (opt.required) {
        return exitWithError(`required option '${formatFlags(opt)}' not specified`);
      }
      if (opt.default !== undefined) {
        result[toCamelCase(opt.name)] = Array.isArray(opt.default) ? [...opt.default] : opt.default;
      }
      continue;
    }
    try {
      const coerce = (/** @type {string} */ v) => coerceValue(opt, v);
      result[toCamelCase(opt.name)] = opt.multiple ? raw.map(coerce) : coerce(raw);
    } catch (err) {
      return exitWithError(toMessage(err));
    }
  }
  return result;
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
  if (first === '-h' || first === '--help') {
    process.stdout.write(renderHelp(spec));
    process.exit(0);
  }
  if (spec.version && (first === '-V' || first === '--version')) {
    process.stdout.write(`${spec.version}\n`);
    process.exit(0);
  }
  if (first.startsWith('-')) {
    return exitWithError(`unknown option '${first}'`);
  }
  const commandSpec = Object.hasOwn(spec.commands, first) ? spec.commands[first] : undefined;
  if (!commandSpec) {
    return exitWithError(`unknown command '${first}'`);
  }
  return {
    command: first,
    options: parseCli({...commandSpec, name: `${spec.name} ${first}`}, rest),
  };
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
 * @param {string | boolean} value
 * @returns {any}
 */
function coerceValue(opt, value) {
  if (typeof value !== 'string') {
    return value;
  }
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
