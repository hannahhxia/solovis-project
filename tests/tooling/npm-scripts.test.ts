/** Every `npm run <name>` the README tells a reviewer to type must exist in package.json. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const scripts = (JSON.parse(read('../../package.json')) as { scripts: Record<string, string> })
  .scripts;

describe('npm scripts named in the README', () => {
  const named = [...read('../../README.md').matchAll(/npm run ([a-z0-9:-]+)/g)].map((m) => m[1]);

  it('finds some', () => {
    expect(named.length).toBeGreaterThan(10);
  });

  it.each([...new Set(named)])('%s exists', (name) => {
    expect(Object.keys(scripts)).toContain(name);
  });
});

describe('the reviewer shortcuts', () => {
  it('demo runs the demo script', () => {
    expect(scripts['demo']).toBe('node scripts/demo.ts');
  });

  it('check installs the browser, then runs the whole gate', () => {
    expect(scripts['check']).toBe('playwright install chromium && npm run verify');
  });

  it('check:all adds the negative checks and the two-instance test', () => {
    expect(scripts['check:all']).toBe(
      'npm run check && npm run verify:negative && npm run test:s3',
    );
  });
});
