/**
 * Negative tests for the executable oracle-independence and module-boundary
 * rules in eslint.config.js (TASKS M0-T04, AGENTS.md §3, D15/O12, O26).
 *
 * The real repository ESLint configuration is loaded. Type-aware parsing is
 * switched off for these virtual files (they are not part of any tsconfig
 * program); the import rules under test do not need type information.
 */
import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const RULE = '@typescript-eslint/no-restricted-imports';
const ORACLE_RULES = new Set([RULE, 'no-restricted-syntax', 'no-restricted-properties']);

const eslint = new ESLint({
  cwd: repoRoot,
  overrideConfig: [
    { files: ['**/*.{ts,tsx,mts,cts}'], ...tseslint.configs.disableTypeChecked },
    {
      files: ['**/*.{ts,tsx,mts,cts}'],
      languageOptions: { parserOptions: { project: false, projectService: false } },
    },
  ],
});

async function restrictedImportMessages(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: `${repoRoot}${filePath}` });
  if (result === undefined) throw new Error(`ESLint returned no result for ${filePath}`);
  const fatal = result.messages.filter((message) => message.fatal === true);
  expect(fatal).toEqual([]);
  return result.messages
    .filter((message) => message.ruleId !== null && ORACLE_RULES.has(message.ruleId))
    .map((message) => message.message);
}

describe('independent oracle import restriction (tests/reference, benchmarks/checker)', () => {
  it.each([
    [
      'tests/reference/model.ts',
      "import { x } from '../../apps/api/src/index.js';\nexport const y = x;\n",
    ],
    ['tests/reference/model.ts', "import * as api from '@solovis/api';\nexport const y = api;\n"],
    [
      'tests/reference/model.ts',
      "import { helper } from '@solovis/shared';\nexport const y = helper;\n",
    ],
    [
      'tests/reference/deep/model.ts',
      "import { helper } from '../../../packages/shared/src/index.js';\nexport const y = helper;\n",
    ],
    [
      'benchmarks/checker/reads.ts',
      "import { resolve } from '../../apps/api/src/domain/resolver.js';\nexport const y = resolve;\n",
    ],
    [
      'benchmarks/checker/reads.ts',
      "import { helper } from '@solovis/shared';\nexport const y = helper;\n",
    ],
  ])('rejects a forbidden import in %s', async (filePath, code) => {
    const messages = await restrictedImportMessages(filePath, code);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('independent oracle');
  });

  // Review finding F1: routes around the direct-import rule.
  it.each([
    [
      'dynamic import',
      'tests/reference/model.ts',
      "export const load = () => import('../../apps/api/src/domain/resolver.js');\n",
    ],
    [
      'dynamic import of a shared value',
      'tests/reference/model.ts',
      "export const load = async () => (await import('@solovis/shared')).normalizeReason;\n",
    ],
    [
      'require call',
      'tests/reference/model.cts',
      "const r = require('../../apps/api/src/domain/resolver.js');\nexport = r;\n",
    ],
    [
      'createRequire',
      'tests/reference/model.ts',
      "import { createRequire } from 'node:module';\nexport const r = createRequire(import.meta.url);\n",
    ],
    [
      'process.getBuiltinModule',
      'tests/reference/model.ts',
      "export const m = process.getBuiltinModule('node:module');\n",
    ],
    [
      'node_modules symlink into shared source',
      'tests/reference/model.ts',
      "import { helper } from '../../node_modules/@solovis/shared/src/index.js';\nexport const y = helper;\n",
    ],
    [
      'node_modules symlink into the API',
      'benchmarks/checker/reads.ts',
      "import { x } from '../../node_modules/@solovis/api/src/index.js';\nexport const y = x;\n",
    ],
    [
      'vi-import-actual',
      'tests/reference/model.ts',
      "import { vi } from 'vitest';\nexport const load = () => vi.importActual('@solovis/shared');\n",
    ],
    [
      'meta-glob',
      'tests/reference/model.ts',
      "export const all = import.meta.glob('../../packages/shared/src/*.ts', { eager: true });\n",
    ],
    [
      'module-require',
      'tests/reference/model.cts',
      "module.require('../../apps/api/src/domain/resolver.js');\n",
    ],
    [
      'global-builtin',
      'tests/reference/model.ts',
      "export const load = globalThis.process.getBuiltinModule('node:module');\n",
    ],
    [
      'path through node_modules to an aliased package',
      'tests/reference/model.ts',
      "import { helper } from '../../node_modules/shared-alias/src/index.js';\nexport const y = helper;\n",
    ],
    [
      'deep @solovis/api path',
      'tests/reference/model.ts',
      "import { resolve } from '@solovis/api/src/domain/resolver.js';\nexport const y = resolve;\n",
    ],
    [
      'type import() expression',
      'tests/reference/model.ts',
      "export type R = typeof import('../../apps/api/src/domain/resolver.js');\n",
    ],
    [
      '.mts oracle file',
      'tests/reference/model.mts',
      "import { helper } from '@solovis/shared';\nexport const y = helper;\n",
    ],
    [
      '.mjs oracle file',
      'benchmarks/checker/reads.mjs',
      "import { resolve } from '../../apps/api/src/domain/resolver.js';\nexport const y = resolve;\n",
    ],
  ])('rejects a %s', async (_, filePath, code) => {
    const messages = await restrictedImportMessages(filePath, code);
    expect(messages.length).toBeGreaterThanOrEqual(1);
    expect(messages.every((message) => message.includes('independent oracle'))).toBe(true);
  });

  it.each([
    [
      'tests/reference/model.ts',
      "import type { Contract } from '@solovis/shared';\nexport type Y = Contract;\n",
    ],
    [
      'benchmarks/checker/reads.ts',
      "import type { Contract } from '../../packages/shared/src/index.js';\nexport type Y = Contract;\n",
    ],
  ])('allows shared type-only imports in %s', async (filePath, code) => {
    expect(await restrictedImportMessages(filePath, code)).toEqual([]);
  });

  it.each([
    [
      'tests/browser/workflow.ts',
      "import { helper } from '@solovis/shared';\nexport const y = helper;\n",
    ],
    [
      'benchmarks/load/runner.ts',
      "import { helper } from '@solovis/shared';\nexport const y = helper;\n",
    ],
  ])('does not restrict unrelated test infrastructure in %s', async (filePath, code) => {
    expect(await restrictedImportMessages(filePath, code)).toEqual([]);
  });
});

describe('module boundaries', () => {
  it('rejects server and Node imports in packages/shared', async () => {
    const messages = await restrictedImportMessages(
      'packages/shared/src/contracts.ts',
      "import Database from 'better-sqlite3';\nimport { readFileSync } from 'node:fs';\nexport const y = [Database, readFileSync];\n",
    );
    expect(messages).toHaveLength(2);
  });

  it('rejects server imports in apps/web', async () => {
    const messages = await restrictedImportMessages(
      'apps/web/src/page.tsx',
      "import Fastify from 'fastify';\nexport const y = Fastify;\n",
    );
    expect(messages).toHaveLength(1);
  });

  it('rejects persistence imports in the pure domain', async () => {
    const messages = await restrictedImportMessages(
      'apps/api/src/domain/resolver.ts',
      "import { db } from '../persistence/connection.js';\nexport const y = db;\n",
    );
    expect(messages).toHaveLength(1);
  });

  it('allows shared contracts in apps/web', async () => {
    expect(
      await restrictedImportMessages(
        'apps/web/src/page.tsx',
        "import { helper } from '@solovis/shared';\nexport const y = helper;\n",
      ),
    ).toEqual([]);
  });
});

describe('browser tests', () => {
  const lint = (code: string) =>
    restrictedImportMessages(
      'tests/browser/any.spec.ts',
      `import { expect, test } from '@playwright/test';\n${code}\n`,
    );

  it.each([
    "test.skip('x', () => {});",
    "test.fixme('x', () => {});",
    "test.only('x', () => {});",
    "test.fail('x', () => { expect(1).toBe(2); });",
    "test.describe.skip('x', () => {});",
    "test.describe.fixme('x', () => {});",
  ])('may not skip, focus or expect failure: %s', async (code) => {
    expect(await lint(code)).toHaveLength(1);
  });

  it('may group and run tests', async () => {
    expect(await lint("test.describe('x', () => { test('y', () => {}); });")).toEqual([]);
  });
});
