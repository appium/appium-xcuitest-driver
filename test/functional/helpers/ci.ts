export const IS_CI = Boolean(process.env.CI);

/**
 * For `{skip: ciSkip('why')}` on tests/suites that pass locally but are unreliable on slow CI
 * runners. The reason is shown in the test report; locally the test runs as usual.
 */
export function ciSkip(reason: string): string | false {
  return IS_CI ? reason : false;
}
