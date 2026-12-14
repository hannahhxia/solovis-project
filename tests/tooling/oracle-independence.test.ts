/**
 * Transitive oracle-independence check (TASKS M0-T04, AGENTS.md §3, O26).
 * ESLint (import-restrictions.test.ts) covers direct imports; this covers
 * routes ESLint cannot see: bridge modules, re-exports, loaders and symlinks.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ORACLE_DIRS } from '../../scripts/lib/oracle-dirs.ts';
import {
  checkOracleImports,
  loadCompilerOptions,
  type OracleCheckResult,
} from '../../scripts/lib/oracle-imports.ts';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

describe('the real repository', () => {
  it('has no oracle file that can reach production code or shared values', () => {
    const result = checkOracleImports({
      rootDir: repoRoot,
      oracleDirs: [...ORACLE_DIRS],
      compilerOptions: loadCompilerOptions(path.join(repoRoot, 'tsconfig.json')),
    });
    expect(result.violations).toEqual([]);
  });
});

/** Oracle file name → expected violation reason fragments (empty: none). */
const ORACLE_CASES: Record<string, { code: string; reasons: string[] }> = {
  'type-only.ts': {
    code: "import type { Contract } from '@solovis/shared';\nexport type X = Contract;\n",
    reasons: [],
  },
  'inline-type.ts': {
    code: "import { type Contract } from '@solovis/shared';\nexport type X = Contract;\n",
    reasons: [],
  },
  'pure-helper.ts': {
    code: "import { add } from '../helpers/pure.js';\nexport const y = add(1, 2);\n",
    reasons: [],
  },
  'type-bridge.ts': {
    code: "import '../helpers/type-bridge.js';\nexport const y = 1;\n",
    reasons: [],
  },
  'shared-value.ts': {
    code: "import { helper } from '@solovis/shared';\nexport const y = helper;\n",
    reasons: ['value import of shared code packages/shared/src/index.ts'],
  },
  'apps-relative.ts': {
    code: "import { resolve } from '../../apps/api/src/domain/resolver.js';\nexport const y = resolve;\n",
    reasons: ['reaches production code apps/api/src/domain/resolver.ts'],
  },
  'api-package.ts': {
    code: "import * as api from '@solovis/api';\nexport const y = api;\n",
    reasons: ['reaches production code apps/api/src/index.ts'],
  },
  'node-modules-path.ts': {
    code: "import { helper } from '../../node_modules/@solovis/shared/src/index.js';\nexport const y = helper;\n",
    reasons: ['value import of shared code packages/shared/src/index.ts'],
  },
  'dynamic-literal.ts': {
    code: "export const load = () => import('../../apps/api/src/domain/resolver.js');\n",
    reasons: ['reaches production code apps/api/src/domain/resolver.ts'],
  },
  'dynamic-variable.ts': {
    code: "const target = '../../apps/api/src/domain/resolver.js';\nexport const load = () => import(target);\n",
    reasons: ['non-literal dynamic import or require'],
  },
  'require.cts': {
    code: "const resolver = require('../../apps/api/src/domain/resolver.js');\nmodule.exports = resolver;\n",
    reasons: ['reaches production code apps/api/src/domain/resolver.ts'],
  },
  'create-require.ts': {
    code: "import { createRequire } from 'node:module';\nexport const load = createRequire(import.meta.url);\n",
    reasons: ['loader module node:module'],
  },
  'vi-import-actual.ts': {
    code: "import { vi } from 'vitest';\nexport const load = () => vi.importActual('@solovis/shared');\n",
    reasons: ['loader member importActual'],
  },
  'meta-glob.ts': {
    code: "export const all = import.meta.glob('../../packages/shared/src/*.ts', { eager: true });\n",
    reasons: ['import.meta.glob loader'],
  },
  'module-require.cts': {
    code: "module.require('../../apps/api/src/domain/resolver.js');\n",
    reasons: ['loader member require'],
  },
  'global-builtin.ts': {
    code: "export const load = globalThis.process.getBuiltinModule('node:module');\n",
    reasons: ['loader member getBuiltinModule', 'global object access'],
  },
  'builtin-module.ts': {
    code: "export const load = process.getBuiltinModule('node:module');\n",
    reasons: ['loader member getBuiltinModule'],
  },
  'bridge.ts': {
    code: "import { resolve } from '../helpers/bridge.js';\nexport const y = resolve;\n",
    reasons: ['reaches production code apps/api/src/domain/resolver.ts'],
  },
  'export-star.ts': {
    code: "export * from '../helpers/bridge.js';\n",
    reasons: ['reaches production code apps/api/src/domain/resolver.ts'],
  },
  'shared-helper-bridge.ts': {
    code: "import { normalize } from '../helpers/shared-bridge.js';\nexport const y = normalize;\n",
    reasons: ['value import of shared code packages/shared/src/index.ts'],
  },
  'model.mts': {
    code: "import { helper } from '@solovis/shared';\nexport const y = helper;\n",
    reasons: ['value import of shared code packages/shared/src/index.ts'],
  },
  'model.mjs': {
    code: "import { resolve } from '../../apps/api/src/domain/resolver.js';\nexport const y = resolve;\n",
    reasons: ['reaches production code apps/api/src/domain/resolver.ts'],
  },
  'missing.ts': {
    code: "import { x } from '../helpers/does-not-exist.js';\nexport const y = x;\n",
    reasons: ['unresolvable local or workspace import ../helpers/does-not-exist.js'],
  },
};

describe('transitive oracle import check (fixture workspace)', () => {
  let root = '';
  let result: OracleCheckResult;

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'oracle-imports-'));
    const write = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    };
    write('package.json', JSON.stringify({ name: 'fixture', private: true, type: 'module' }));
    write(
      'packages/shared/package.json',
      JSON.stringify({
        name: '@solovis/shared',
        type: 'module',
        exports: { '.': { source: './src/index.ts', default: './dist/index.js' } },
      }),
    );
    write(
      'packages/shared/src/index.ts',
      'export const helper = 1;\nexport type Contract = { a: number };\nexport const normalize = (s: string) => s.trim();\n',
    );
    write(
      'apps/api/package.json',
      JSON.stringify({
        name: '@solovis/api',
        type: 'module',
        exports: { '.': { source: './src/index.ts' } },
      }),
    );
    write('apps/api/src/index.ts', "export * from './domain/resolver.js';\n");
    write('apps/api/src/domain/resolver.ts', 'export const resolve = () => 1;\n');
    write('tests/helpers/pure.ts', 'export const add = (a: number, b: number) => a + b;\n');
    write(
      'tests/helpers/bridge.ts',
      "export { resolve } from '../../apps/api/src/domain/resolver.js';\n",
    );
    write('tests/helpers/type-bridge.ts', "export type { Contract } from '@solovis/shared';\n");
    write('tests/helpers/shared-bridge.ts', "export { normalize } from '@solovis/shared';\n");
    mkdirSync(path.join(root, 'node_modules/@solovis'), { recursive: true });
    symlinkSync('../../packages/shared', path.join(root, 'node_modules/@solovis/shared'), 'dir');
    symlinkSync('../../apps/api', path.join(root, 'node_modules/@solovis/api'), 'dir');
    for (const [name, { code }] of Object.entries(ORACLE_CASES))
      write(`tests/reference/${name}`, code);
    write(
      'benchmarks/checker/reads.ts',
      "import { resolve } from '../../tests/helpers/bridge.js';\nexport const y = resolve;\n",
    );

    result = checkOracleImports({
      rootDir: root,
      oracleDirs: ['tests/reference', 'benchmarks/checker'],
      compilerOptions: {
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        customConditions: ['source'],
        allowJs: true,
        allowImportingTsExtensions: true,
        noEmit: true,
      },
    });
  });

  afterAll(() => {
    if (root !== '') rmSync(root, { recursive: true, force: true });
  });

  it('scans every oracle file, whatever its extension', () => {
    expect(result.oracleFiles).toEqual(
      expect.arrayContaining([
        'tests/reference/model.mts',
        'tests/reference/model.mjs',
        'tests/reference/require.cts',
        'benchmarks/checker/reads.ts',
      ]),
    );
    expect(result.oracleFiles).toHaveLength(Object.keys(ORACLE_CASES).length + 1);
  });

  it.each(Object.entries(ORACLE_CASES))('%s', (name, { reasons }) => {
    const found = result.violations
      .filter((violation) => violation.oracle === `tests/reference/${name}`)
      .map((violation) => violation.reason);
    expect(found).toHaveLength(reasons.length);
    reasons.forEach((reason, index) => {
      expect(found[index]).toContain(reason);
    });
  });

  it('reports the chain through a bridge module', () => {
    expect(result.violations).toContainEqual({
      oracle: 'benchmarks/checker/reads.ts',
      chain: ['benchmarks/checker/reads.ts', 'tests/helpers/bridge.ts'],
      reason: expect.stringContaining(
        'reaches production code apps/api/src/domain/resolver.ts',
      ) as string,
    });
  });
});
