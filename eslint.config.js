// @ts-check
// ESLint flat config (O05): typescript-eslint recommended type-checked rules,
// targeted safety rules, React Hooks rules and executable module boundaries
// (D15/O12, AGENTS.md §3). Prettier owns formatting; `npm run lint` runs with
// --max-warnings=0, so warnings fail the gate too.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { ORACLE_DIRS } from './scripts/lib/oracle-dirs.ts';

const TS_FILES = ['**/*.{ts,tsx,mts,cts}'];
const JS_FILES = ['**/*.{js,mjs,cjs}'];
const TEST_FILES = ['**/*.test.{ts,tsx,mts,cts}'];
// Playwright's own `forbidOnly` catches `.only` but lets a skipped test pass.
const BROWSER_TEST_FILES = ['**/*.spec.ts'];

/** Independent reference model and checker (M1-T02, M2-T04, M5-T03/T04, O26). Every source extension. */
export const ORACLE_FILES = ORACLE_DIRS.map((dir) => `${dir}/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`);

const ORACLE_MESSAGE =
  'The independent oracle must be written from the design, not production code: no production API/web imports and only type imports from @solovis/shared (AGENTS.md §3, O26).';
const ORACLE_LOADER_MESSAGE =
  'The independent oracle may not load modules dynamically or through Node loader APIs, which would bypass the import restrictions (AGENTS.md §3, O26). Use static imports.';

/** No focused or skipped tests in committed code. */
const FOCUSED_TEST_RESTRICTIONS = ['describe', 'it', 'test'].flatMap((object) =>
  ['only', 'skip'].map((property) => ({
    object,
    property,
    message:
      'Do not commit focused or skipped tests; use an explicit condition (skipIf) with a reason.',
  })),
);

const NODE_BUILTINS = ['node:*'];
const SERVER_PACKAGES = ['fastify', '@fastify/*', 'better-sqlite3', 'secure-json-parse', 'pino'];
const UI_PACKAGES = ['react', 'react-dom', 'react-dom/*', 'react-router'];

export default defineConfig([
  globalIgnores([
    '**/dist/**',
    '**/coverage/**',
    '**/node_modules/**',
    'var/**',
    'playwright-report/**',
    'test-results/**',
  ]),

  { linterOptions: { reportUnusedDisableDirectives: 'error' } },

  js.configs.recommended,

  {
    files: JS_FILES,
    languageOptions: { globals: { ...globals.node } },
  },

  {
    files: TS_FILES,
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: [
          './tsconfig.json',
          './packages/shared/tsconfig.json',
          './apps/api/tsconfig.json',
          './apps/web/tsconfig.json',
          './apps/web/tsconfig.node.json',
        ],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Value truthiness must never decide access: zero is a valid grant (D2).
      '@typescript-eslint/strict-boolean-expressions': [
        'error',
        {
          allowString: false,
          allowNumber: false,
          allowNullableObject: true,
          allowNullableBoolean: false,
          allowNullableString: false,
          allowNullableNumber: false,
          allowAny: false,
        },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: false, requireDefaultForNonUnion: true },
      ],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      // Compiler suppressions must be justified.
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-check': false,
          minimumDescriptionLength: 10,
        },
      ],
      eqeqeq: ['error', 'always'],
    },
  },

  {
    files: JS_FILES,
    extends: [tseslint.configs.disableTypeChecked],
  },

  // Tests: no focused or skipped tests in committed code.
  {
    files: TEST_FILES,
    rules: { 'no-restricted-properties': ['error', ...FOCUSED_TEST_RESTRICTIONS] },
  },

  {
    files: BROWSER_TEST_FILES,
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "MemberExpression[property.name=/^(only|skip|fixme|fail)$/]:matches([object.name='test'], [object.property.name='describe'])",
          message: 'Do not commit focused, skipped or expected-to-fail browser tests.',
        },
      ],
    },
  },

  // Application source: structured logging only, no console output.
  {
    files: ['apps/*/src/**/*.{ts,tsx,mts,cts}', 'packages/*/src/**/*.{ts,mts,cts}'],
    rules: { 'no-console': 'error' },
  },

  // Shared contracts: no server, browser framework, SQL or Node runtime (D15/O12).
  {
    files: ['packages/shared/src/**/*.{ts,mts,cts}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                ...NODE_BUILTINS,
                ...SERVER_PACKAGES,
                ...UI_PACKAGES,
                '@solovis/api',
                '@solovis/web',
                '**/apps/**',
              ],
              message:
                'packages/shared holds structural contracts only: no server, UI, SQL or Node runtime imports (D15/O12).',
            },
          ],
        },
      ],
    },
  },

  // Pure domain: no SQL, HTTP, clock or Node runtime (D15/O12).
  {
    files: ['apps/api/src/domain/**/*.{ts,mts,cts}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                ...NODE_BUILTINS,
                ...SERVER_PACKAGES,
                '**/persistence/**',
                '**/http/**',
                '**/services/**',
              ],
              message:
                'The domain is pure and deterministic: no SQL, HTTP, services or Node runtime imports (D15/O12).',
            },
          ],
        },
      ],
    },
  },

  // Browser UI: shared contracts only, no server code (D15/O12).
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat['recommended-latest']],
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                ...NODE_BUILTINS,
                ...SERVER_PACKAGES,
                '@solovis/api',
                '@solovis/api/*',
                '**/apps/api/**',
              ],
              message:
                'The admin UI uses shared contracts and HTTP only; never server code (D15/O12).',
            },
          ],
        },
      ],
    },
  },

  // Independent oracle: never production semantics (TASKS M0-T04, O26). This
  // lint rule covers direct imports; tests/tooling/oracle-independence.test.ts
  // also follows imports transitively (bridge modules, loader calls).
  {
    files: ORACLE_FILES,
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          // Unanchored patterns match bare package names, deep paths and relative paths.
          patterns: [
            {
              group: [
                '**/@solovis/api',
                '**/@solovis/api/**',
                '**/@solovis/web',
                '**/@solovis/web/**',
                '**/apps/**',
              ],
              message: ORACLE_MESSAGE,
            },
            {
              group: ['**/@solovis/shared', '**/@solovis/shared/**', '**/packages/shared/**'],
              allowTypeImports: true,
              message: ORACLE_MESSAGE,
            },
            // Paths through node_modules reach workspace packages via their symlinks.
            { group: ['**/node_modules/**'], message: ORACLE_MESSAGE },
            {
              group: [
                'module',
                'node:module',
                'vm',
                'node:vm',
                'worker_threads',
                'node:worker_threads',
                'child_process',
                'node:child_process',
              ],
              message: ORACLE_LOADER_MESSAGE,
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: ORACLE_LOADER_MESSAGE },
        { selector: "CallExpression[callee.name='require']", message: ORACLE_LOADER_MESSAGE },
        { selector: 'TSExternalModuleReference', message: ORACLE_LOADER_MESSAGE },
        { selector: 'TSImportType', message: ORACLE_LOADER_MESSAGE },
        // Loaders reached through another object: vi, module, process or a global.
        {
          selector: 'Identifier[name=/^(getBuiltinModule|createRequire|importActual|importMock)$/]',
          message: ORACLE_LOADER_MESSAGE,
        },
        {
          selector:
            'MemberExpression[property.value=/^(require|getBuiltinModule|createRequire|importActual|importMock)$/]',
          message: ORACLE_LOADER_MESSAGE,
        },
        { selector: "MemberExpression[property.name='require']", message: ORACLE_LOADER_MESSAGE },
        { selector: 'Identifier[name=/^(globalThis|global)$/]', message: ORACLE_LOADER_MESSAGE },
        {
          selector: "MemberExpression[object.type='MetaProperty'][property.name=/^glob/]",
          message: ORACLE_LOADER_MESSAGE,
        },
      ],
      // Repeats the test-file restrictions, because a later block replaces the rule's options.
      'no-restricted-properties': ['error', ...FOCUSED_TEST_RESTRICTIONS],
      'no-eval': 'error',
      'no-new-func': 'error',
    },
  },

  prettier,
]);
