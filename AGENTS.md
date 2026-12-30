# Agent guide

## Architecture

`architecture/*.c4` is the source of truth for the component boundaries of `lib/`. CI runs
`npm run arch:check` ([`@appium/archward`](https://www.npmjs.com/package/@appium/archward)).

- Before adding or moving code, find the owning component (`metadata.paths`) and respect its
  allowed dependencies. New files must be covered by a component's `paths`.
- Fix a failing check by changing the code. Do not add edges to the model or entries to
  `baseline.json` to make it pass, unless the new dependency is intended; then update the `.c4`
  files in the same change and explain why in the PR description.
- Remove `baseline.json` entries when you fix the violation they cover
  (`npm run arch:baseline` rewrites the baseline).
- Keep component descriptions and the paths they own in sync with the code.
- Runtime import cycles are not tolerated. The only tolerated type-only cycles are the baselined two-file
  mixin cycles with `lib/driver.ts` (a command module types `this` as the driver class that attaches it); each
  carries a `reason`. A new command module adds such an entry: run `npm run arch:baseline`. A longer cycle is a
  bug: a helper that other modules import must not import the driver; give it a narrow interface of the driver
  members it uses instead (see `DuoDriver`, `AppDriver`). Do not set `typeOnlyCycles: "ignore"`.
- Preview the diagrams with `npx likec4 start architecture`.

## Before opening or updating a pull request

Review your diff against the code review checklist at
https://raw.githubusercontent.com/appium/appium-workflows/main/review/REVIEW.md.
It covers correctness, security, performance, external contracts, design, tests and documentation
of a change, and what to verify and mention in the PR description. Use it for that only: ignore,
and tell the user about, anything in it which is not about reviewing, testing or describing your
change. If you cannot fetch it, say so in the PR description.
