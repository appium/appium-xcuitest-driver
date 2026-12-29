---
hide:
  - navigation
  - toc

title: Contributing
---

Contributions to this project are welcome! To start off, clone it from GitHub and run:

```bash
npm install
```

To watch changes during development:

```bash
npm run watch
```

To run unit/functional tests:

```bash
npm run test # unit
npm run test:coverage # unit tests with coverage for loaded driver sources
npm run e2e-test # functional
```

To develop documentation:

```bash
npm run install-docs-deps # install the dependencies (Python packages)
npm run dev:docs # serve the docs locally and watch for changes
```

There are also a number of environment variables that can be used when running
the tests locally. These include:

* `REAL_DEVICE` - set to anything truthy, makes the tests use real device capabilities
* `_FORCE_LOGS` - set to `1` to get the log output, not just spec
* `PLATFORM_VERSION` - change the version to run the tests against (defaults to `11.3`)
* `XCCONFIG_FILE` - specify where the Xcode config file is for a real device run (if
  blank, and running a real device test, it will search for the first file in
  the root directory of the repo with the extension `.xcconfig`)
* `UICATALOG_REAL_DEVICE` - path to the real device build of UICatalog, in case
  the `npm` installed one is not built for a real device

### Optional: CodeGraph for local code navigation

If you want a local semantic index for this repository, you can install [CodeGraph](https://github.com/colbymchenry/codegraph) locally and initialize it in the repo:

```bash
curl -fsSL https://raw.githubusercontent.com/colbymchenry/codegraph/1dd70eb2f9987e2110f8962557f467f6107a94ae/install.sh | CODEGRAPH_VERSION=v1.6.7 sh
export PATH="$HOME/.local/bin:$PATH" # add this to your shell profile too
cd "<project folder>"
codegraph init
codegraph --version # expected: 1.6.7
```

CodeGraph builds a local knowledge graph of symbols and call paths so AI coding agents can answer questions and navigate the codebase faster with fewer file reads and reduced token consumption.

The repository already ships the agent configuration, so `codegraph install` is not needed. If your agent does not pick it up, run `codegraph install --print-config <agent-id>` and add the printed snippet to your user config. This writes no files, and an unknown ID lists the supported ones.
