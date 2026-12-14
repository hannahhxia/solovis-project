/**
 * Demonstrates that `npm run verify` passes on the current tree and fails at
 * the intended step for each deliberate violation (TASKS M0-T04 acceptance).
 *
 * The current working tree (tracked and untracked, not ignored files) is
 * copied to a temporary directory and installed with `npm ci`; the
 * repository itself is never modified. Each case applies one violation,
 * runs verify, records the exit status and failing step, then reverts.
 *
 * Run: npm run verify:negative   (exit 0 = every case behaved as expected)
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Case {
  readonly name: string;
  /** The verify step expected to fail, or null when verify must pass. */
  readonly expectedFailingStep: string | null;
  readonly files: Readonly<Record<string, string>>;
}

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const cases: readonly Case[] = [
  { name: 'clean tree', expectedFailingStep: null, files: {} },
  {
    name: 'README first line has trailing space',
    expectedFailingStep: 'check:readme',
    files: { 'README.md': 'reqs not read \n\n# Solovis Entitlements Service\n' },
  },
  {
    name: 'unformatted source',
    expectedFailingStep: 'format:check',
    files: { 'packages/shared/src/format-violation.ts': 'export const  formatViolation = 1;\n' },
  },
  {
    name: 'type error',
    expectedFailingStep: 'typecheck',
    files: {
      'packages/shared/src/type-violation.ts':
        "export const typeViolation: number = 'not a number';\n",
    },
  },
  {
    name: 'lint error (numeric truthiness, D2)',
    expectedFailingStep: 'lint',
    files: {
      'packages/shared/src/lint-violation.ts':
        "export function lintViolation(limit: number | undefined): string {\n  if (limit) {\n    return 'granted';\n  }\n  return 'denied';\n}\n",
    },
  },
  {
    name: 'oracle imports production code',
    expectedFailingStep: 'lint',
    files: {
      'tests/reference/import-violation.ts':
        "import * as api from '../../apps/api/src/index.js';\n\nexport const importViolation = api;\n",
    },
  },
  {
    name: 'failing test',
    expectedFailingStep: 'test',
    files: {
      'tests/tooling/failing-violation.test.ts':
        "import { expect, it } from 'vitest';\n\nit('fails deliberately', () => {\n  expect(1).toBe(2);\n});\n",
    },
  },
  {
    name: 'failing browser test',
    expectedFailingStep: 'test:smoke',
    files: {
      'tests/browser/failing-violation.spec.ts':
        "import { expect, test } from '@playwright/test';\n\ntest('fails deliberately', () => {\n  expect(1).toBe(2);\n});\n",
    },
  },
];

function copyWorkingTree(target: string): void {
  const listed = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd: repoRoot,
    },
  )
    .toString('utf8')
    .split('\0')
    .filter((path) => path !== '' && existsSync(join(repoRoot, path)));
  for (const path of listed) {
    mkdirSync(dirname(join(target, path)), { recursive: true });
    cpSync(join(repoRoot, path), join(target, path));
  }
}

function lastStep(output: string): string | null {
  const steps = [...output.matchAll(/^> solovis-entitlements@[^ ]+ ([\w:-]+)$/gm)]
    .map((match) => match[1])
    .filter((step): step is string => step !== undefined && step !== 'verify');
  return steps.at(-1) ?? null;
}

const work = mkdtempSync(join(tmpdir(), 'solovis-verify-negative-'));
let unexpected = 0;
try {
  copyWorkingTree(work);
  console.log(`copied working tree to a temporary directory; running npm ci`);
  execFileSync('npm', ['ci', '--no-audit'], { cwd: work, stdio: 'ignore' });

  for (const testCase of cases) {
    const originals = new Map<string, Buffer | null>();
    for (const [path, content] of Object.entries(testCase.files)) {
      const full = join(work, path);
      originals.set(path, existsSync(full) ? readFileSync(full) : null);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    }
    const run = spawnSync('npm', ['run', 'verify'], { cwd: work, encoding: 'utf8' });
    const output = `${run.stdout}${run.stderr}`;
    const failingStep = run.status === 0 ? null : lastStep(output);
    const ok =
      testCase.expectedFailingStep === null
        ? run.status === 0
        : run.status !== 0 && failingStep === testCase.expectedFailingStep;
    if (!ok) unexpected += 1;
    console.log(
      `${ok ? 'PASS' : 'FAIL'}  ${testCase.name}: verify exit=${String(run.status)} failing step=${failingStep ?? 'none'} (expected ${testCase.expectedFailingStep ?? 'pass'})`,
    );
    for (const [path, original] of originals) {
      const full = join(work, path);
      if (original === null) rmSync(full);
      else writeFileSync(full, original);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(
  unexpected === 0
    ? 'RESULT: verify passes on the clean tree and fails at the intended step for every violation'
    : `RESULT: ${String(unexpected)} unexpected outcome(s)`,
);
process.exitCode = unexpected === 0 ? 0 : 1;
