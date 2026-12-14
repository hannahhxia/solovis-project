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
const tampering =
  (alter: ((body: Body) => void) | 'lose') =>
  (request: typeof fetch): typeof fetch => {
    let evaluations = 0;
    return async (input, init) => {
      const response = await request(input, init);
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
  };

async function run(intercept?: (request: typeof fetch) => typeof fetch) {
  const { directory } = await capture({
    profile: 'demo',
    edits: true,
    rate: RATE,
    warmupSeconds: 1,
    seconds: 2,
    out,
    fromSource: true,
    ...(intercept === undefined ? {} : { intercept }),
  });
  const result = report(directory);
  // A busy test machine can put the generator behind, and two edits can each be
  // missed by the reads; nothing else may be invalid.
  const invalid = result.validity.reasons.filter(
    (r) => !r.startsWith('the load generator') && r !== 'no read overlapped one kind of edit',
  );
  return { directory, result, invalid };
}

describe('a real run', () => {
  it('is checked and judged, and judged the same again from its files', async () => {
    const { directory, result, invalid } = await run();
    expect(invalid).toEqual([]);
    expect(result.correctness).toEqual({ correct: true, reasons: [] });
    expect(result.checker.counts).toMatchObject({ reads: 300, writes: 2 });
    expect(result.acceptanceRun).toBe(false);
    // Connections are kept alive and reused, not opened for each request.
    const { connectionsOpened } = result.generator as unknown as { connectionsOpened: number };
    expect(connectionsOpened).toBeGreaterThan(0);
    expect(connectionsOpened).toBeLessThan(50);
    expect(result.exitCode).toBe(result.validity.valid ? 0 : 3);
    expect(report(directory).exitCode).toBe(result.exitCode);
    expect(readFileSync(path.join(directory, 'report.md'), 'utf8')).toContain('Correctness:');
  }, 60_000);

  it.each<[string, (body: Body) => void, string]>([
    [
      'a flipped decision',
      (body) => {
        body['allowed'] = body['allowed'] !== true;
      },
      'read-mismatch',
    ],
    [
      'a stale revision',
      (body) => {
        body['policyRevision'] = 0;
      },
      'stale',
    ],
    [
      'an added identity field',
      (body) => {
        body['actor'] = 'demo-admin-1';
      },
      'leak',
    ],
  ])(
    'is rejected as wrong for %s',
    async (_name, alter, code) => {
      const { result, invalid } = await run(tampering(alter));
      expect(invalid).toEqual([]);
      expect(result.checker.verdict).toBe('correctness-failure');
      expect(Object.keys(result.checker.findings)).toContain(code);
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
