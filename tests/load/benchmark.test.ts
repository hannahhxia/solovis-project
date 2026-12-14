// M5-T05: the whole path on real HTTP, at a correctness-only rate, with one
// answer altered between the server and the harness.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { capture } from '../../benchmarks/load/capture.ts';
import { report } from '../../benchmarks/report/report.ts';

const out = mkdtempSync(path.join(tmpdir(), 'benchmark-test-'));
afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});

const RATE = 100;
/** A read in the second half of the window, after the first edit. */
const TARGET = RATE + 150;

type Body = Record<string, unknown>;

/** Alters one evaluation answer, or loses it; everything else passes through. */
function tampering(alter: ((body: Body) => void) | 'lose'): typeof fetch {
  let evaluations = 0;
  return async (input, init) => {
    const response = await fetch(input, init);
    const url = typeof input === 'string' ? input : '';
    if (!url.includes('/entitlements/') || ++evaluations !== TARGET + 1) return response;
    if (alter === 'lose') throw new TypeError('the answer was lost');
    const body = (await response.json()) as Body;
    alter(body);
    return new Response(JSON.stringify(body), {
      status: response.status,
      headers: response.headers,
    });
  };
}

async function run(request?: typeof fetch) {
  const { directory } = await capture({
    profile: 'demo',
    edits: true,
    rate: RATE,
    warmupSeconds: 1,
    seconds: 2,
    out,
    fromSource: true,
    ...(request === undefined ? {} : { request }),
  });
  const result = report(directory);
  // A busy test machine can put the generator behind; nothing else may be invalid.
  const invalid = result.validity.reasons.filter((r) => !r.startsWith('the load generator'));
  return { directory, result, invalid };
}

describe('a real run', () => {
  it('is checked and judged, and judged the same again from its files', async () => {
    const { directory, result, invalid } = await run();
    expect(invalid).toEqual([]);
    expect(result.correctness).toEqual({ correct: true, reasons: [] });
    expect(result.checker.counts).toMatchObject({ reads: 300, writes: 2 });
    expect(result.acceptanceRun).toBe(false);
    expect(result.exitCode).toBe(result.validity.valid ? 0 : 3);
    expect(report(directory).exitCode).toBe(result.exitCode);
    expect(readFileSync(path.join(directory, 'report.md'), 'utf8')).toContain('Correctness:');
  }, 60_000);

  it.each<[string, (body: Body) => void]>([
    [
      'a flipped decision',
      (body) => {
        body['allowed'] = body['allowed'] !== true;
      },
    ],
    [
      'a stale revision',
      (body) => {
        body['policyRevision'] = 0;
      },
    ],
    [
      'an added identity field',
      (body) => {
        body['actor'] = 'demo-admin-1';
      },
    ],
  ])(
    'is rejected as wrong for %s',
    async (_name, alter) => {
      const { result, invalid } = await run(tampering(alter));
      expect(invalid).toEqual([]);
      expect(result.checker.verdict).toBe('correctness-failure');
      expect(result.correctness.correct).toBe(false);
      expect(result.exitCode).toBe(result.validity.valid ? 1 : 3);
    },
    60_000,
  );

  it('is invalid evidence when an answer is lost', async () => {
    const { result } = await run(tampering('lose'));
    expect(result.checker.verdict).toBe('invalid-evidence');
    expect(result.exitCode).toBe(3);
  }, 60_000);
});
