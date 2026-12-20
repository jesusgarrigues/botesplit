import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/**', 'data/**', 'public/icons/**'] },
  js.configs.recommended,
  { files: ['src/**/*.js', 'src/**/*.mjs', '.github/scripts/*.mjs', 'test/**/*.js', 'test/**/*.mjs', 'eslint.config.js', 'shared/**/*.js'], languageOptions: { globals: { ...globals.node }, ecmaVersion: 2024, sourceType: 'module' } },
  { files: ['public/**/*.js'], ignores: ['public/sw.js'], languageOptions: { globals: { ...globals.browser }, ecmaVersion: 2024, sourceType: 'module' } },
  { files: ['public/sw.js'], languageOptions: { globals: { ...globals.serviceworker }, ecmaVersion: 2024, sourceType: 'script' } },
  { files: ['test/e2e/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }], 'no-empty': ['error', { allowEmptyCatch: true }], eqeqeq: ['error', 'always'], 'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error' } },
];
