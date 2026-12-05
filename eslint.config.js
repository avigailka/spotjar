// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    rules: {
      // Apostrophes and quotes in text are fine in React Native (this rule is meant for HTML pages)
      'react/no-unescaped-entities': 'off',
    },
  },
]);
