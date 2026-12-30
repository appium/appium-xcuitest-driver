import appiumConfig, {defineConfig, ignorePatterns} from '@appium/oxc-config/oxlint';

export default defineConfig({
  extends: [appiumConfig],
  ignorePatterns: [...ignorePatterns, 'docs/**'],
  overrides: [{files: ['lib/page-scripts/**'], env: {browser: true}}],
});
