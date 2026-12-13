/**
 * CLI for the exact README first-line rule (R3 AC4). Part of `npm run verify`.
 * Run: node scripts/check-readme-first-line.ts   (exit 0 = first line exact)
 */
import { readFileSync } from 'node:fs';
import { checkReadmeFirstLine } from './lib/readme-first-line.ts';

const readmePath = new URL('../README.md', import.meta.url);
const result = checkReadmeFirstLine(readFileSync(readmePath));

if (result.ok) {
  console.log('README first line OK: exactly "reqs not read"');
} else {
  console.error(`README first line check FAILED: ${result.reason}`);
  process.exitCode = 1;
}
