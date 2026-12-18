import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'test-results', 'playwright-report'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.strict],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-globals': ['error', { name: 'localStorage', message: 'Use src/lib/ui-preferences.ts; never persist auth or domain data in browser storage.' }, { name: 'sessionStorage', message: 'Only src/api/session-instance.ts (non-secret tab marker, ADR 0002); never persist auth or domain data in browser storage.' }],
      'no-restricted-properties': ['error', { object: 'window', property: 'localStorage', message: 'Use src/lib/ui-preferences.ts.' }, { object: 'window', property: 'sessionStorage', message: 'Never persist auth or domain data in browser storage.' }],
      'no-restricted-syntax': ['error', { selector: "CallExpression[callee.name='alert']", message: 'Use toasts/dialogs, not blocking native alerts.' }, { selector: "CallExpression[callee.name='confirm']", message: 'Use ConfirmDialog.' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // Database-driven vocabulary (docs/backend/claude-lookups.md): production code reads GET /lookups only. The contract
    // fixture and the test catalog built from it stay in tests.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['**/fixtures/**', '**/contracts/fixtures/*', '@/test/*', '**/test/catalog'], message: 'Static lookup data is for tests only; use useCatalog() (GET /lookups).' }] }],
    },
  },
);
