// M5-T05: the thresholds, the exit codes and their order, and missing evidence.
import { describe, expect, it } from 'vitest';
import type { Exchange } from '../../benchmarks/load/dispatch.ts';
import { percentiles } from '../../benchmarks/load/percentiles.ts';
import { judge, type Evidence, type RunFacts } from '../../benchmarks/report/judge.ts';
import type { SeedManifest } from '../../tests/reference/manifest.ts';

const MS = 1_000_000n;
const manifest = { accounts: [] } as unknown as SeedManifest;

const facts = (over: Partial<RunFacts['run']> = {}): RunFacts => ({
  environment: { uncommittedChanges: false },
  run: {
    profile: 'demo',
    edits: false,
    offeredRate: 2000,
    warmupSeconds: 0,
    windowSeconds: 1,
    ...over,
  },
  generator: { latenessMs: { p99: 1 }, eventLoopDelayP99Ms: 0 },
  server: { exitCode: 0, metrics: {} },
});

/** `count` reads spread over one second, each answered after `tookNs`. */
const reads = (count: number, tookNs = 1n * MS): Exchange[] =>
  Array.from({ length: count }, (_, seq) => {
    const due = (BigInt(seq) * 1000n * MS) / BigInt(count);
    return {
      kind: 'request',
      phase: 'measured',
      seq,
      method: 'GET',
      path: '/v1/accounts/a/entitlements/k',
      actor: null,
      requestBody: null,
      due: String(due),
      start: String(due),
      end: String(due + tookNs),
      status: 200,
      cacheControl: 'no-store',
      responseBody: '{}',
    };
  });

const evidence = (over: Partial<Evidence> = {}): Evidence => ({
  facts: facts(),
  manifest,
  requests: reads(2000),
  window: { start: 0n, end: 1000n * MS },
  check: { verdict: 'pass', findings: [] },
  ...over,
});

const slowFrom = (index: number, tookNs: bigint) => {
  const requests = reads(2000);
  return requests.map((r, i) => (i < index ? r : { ...r, end: String(BigInt(r.start) + tookNs) }));
};

describe('nearest-rank percentiles', () => {
  it('take the value at the rank, never an average', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentiles(hundred)).toEqual({ count: 100, p50: 50, p95: 95, p99: 99, max: 100 });
    expect(percentiles([7])).toMatchObject({ p50: 7, p99: 7 });
    expect(percentiles([])).toMatchObject({ count: 0, p50: null });
  });
});

describe('the verdict', () => {
  it('passes at exactly the targets, without claiming R2 for a short run', () => {
    const result = judge(evidence({ requests: reads(2000, 5n * MS) }));
    // The last arrivals finish after the window, so fewer than 2000 count in it.
    expect(result.performance.reasons).toEqual(['1990.0 evaluations a second']);
    const longer = judge(
      evidence({ requests: reads(2011, 5n * MS), facts: facts({ offeredRate: 2011 }) }),
    );
    expect([longer.exitCode, longer.claim]).toEqual([
      0,
      'meets the targets; not the acceptance run, so no R2 claim',
    ]);
  });

  it.each([
    ['p50', 999, 5n * MS + 1n],
    ['p95', 1899, 10n * MS + 1n],
    ['p99', 1979, 20n * MS + 1n],
  ])('misses %s by a nanosecond from the request at its rank', (level, index, took) => {
    const result = judge(evidence({ requests: slowFrom(index, took) }));
    expect(result.exitCode).toBe(2);
    expect(result.performance.reasons.join()).toContain(`${level} from dispatch`);
  });

  it('counts an unanswered arrival as infinitely slow, not as absent', () => {
    const requests = reads(2000).map((r, i) =>
      i < 1970 ? r : { ...r, end: null, status: null, failure: 'deadline' as const },
    );
    const result = judge(evidence({ requests }));
    expect(result.performance.latencyMs.fromDue.p99).toBe(Infinity);
    expect(result.performance.reasons.join()).toContain('30 arrivals refused or past two seconds');
    expect(result.exitCode).toBe(2);
  });

  it('judges no speed below the target rate, and claims none', () => {
    const result = judge(
      evidence({ requests: reads(100, 50n * MS), facts: facts({ offeredRate: 100 }) }),
    );
    expect([result.exitCode, result.performance.judged]).toEqual([0, false]);
    expect(result.claim).toContain('no throughput or latency claim');
  });

  it('ranks invalid evidence over a wrong answer over a slow one', () => {
    const slow = slowFrom(0, 30n * MS);
    const wrong = slow.map((r, i) => (i === 0 ? { ...r, status: 500 } : r));
    expect(judge(evidence({ requests: slow })).exitCode).toBe(2);
    expect(judge(evidence({ requests: wrong })).exitCode).toBe(1);
    expect(
      judge(evidence({ requests: wrong, check: { verdict: 'invalid-evidence', findings: [] } }))
        .exitCode,
    ).toBe(3);
    expect(
      judge(evidence({ check: { verdict: 'correctness-failure', findings: [] } })).exitCode,
    ).toBe(1);
  });

  it.each<[string, Partial<Evidence>]>([
    ['an arrival is missing', { requests: reads(1999) }],
    ['the window is not the planned one', { window: { start: 0n, end: 900n * MS } }],
    [
      'the generator fell behind',
      { facts: { ...facts(), generator: { latenessMs: { p99: 6 }, eventLoopDelayP99Ms: 0 } } },
    ],
    [
      'the generator stalled',
      { facts: { ...facts(), generator: { latenessMs: { p99: 1 }, eventLoopDelayP99Ms: 6 } } },
    ],
    ['the server crashed', { facts: { ...facts(), server: { exitCode: 1, metrics: {} } } }],
    [
      'the server gave no counters',
      { facts: { ...facts(), server: { exitCode: 0, metrics: null } } },
    ],
  ])('is invalid evidence when %s', (_name, over) => {
    expect(judge(evidence(over)).exitCode).toBe(3);
  });

  const acceptance = {
    profile: 'acceptance',
    edits: true,
    offeredRate: 2050,
    warmupSeconds: 10,
    windowSeconds: 60,
  };

  it('requires the coverage minima of the acceptance run', () => {
    const result = judge(evidence({ facts: facts(acceptance) }));
    expect(result.exitCode).toBe(3);
    expect(result.validity.reasons.join()).toContain('lack affected reads');
    expect(result.validity.reasons.join()).toContain('too little overlap with plan edits');
    expect(result.validity.reasons.join()).toContain('enum/default/denied');
  });

  it('asks a shorter run at the target rate only to have read across both edits', () => {
    const result = judge(evidence({ facts: facts({ edits: true }) }));
    expect(result.validity.reasons).toContain('no read overlapped one kind of edit');
    expect(result.validity.reasons.join()).not.toContain('lack affected reads');
  });

  it('does not fail a slow run for missing overlap, but says it did', () => {
    const slow = facts({ edits: true, offeredRate: 100, windowSeconds: 1 });
    const read = reads(100);
    const edit: Exchange = {
      ...(read[50] as Exchange),
      seq: 100,
      method: 'PUT',
      responseBody: '{"changed":true,"policyRevision":1}',
    };
    const result = judge(evidence({ facts: slow, requests: [...read, edit] }));
    expect(result.validity.reasons.join()).not.toContain('overlap');
    expect(result.claim).toContain('no throughput or latency claim');
    expect(result.claim).toContain('not every kind of edit was read');
  });

  it.each([
    ['the profile', { profile: 'demo' }],
    ['edits', { edits: false }],
    ['the rate', { offeredRate: 2049 }],
    ['the warm-up', { warmupSeconds: 9 }],
    ['the duration', { windowSeconds: 59 }],
  ])('is not the acceptance run if %s differs', (_name, over) => {
    expect(judge(evidence({ facts: facts(acceptance) })).acceptanceRun).toBe(true);
    const result = judge(evidence({ facts: facts({ ...acceptance, ...over }) }));
    expect(result.acceptanceRun).toBe(false);
  });

  it('reports a wrong answer even when the evidence is also incomplete', () => {
    const check = {
      verdict: 'invalid-evidence',
      findings: [{ kind: 'evidence' }, { kind: 'correctness' }],
    } as const;
    const result = judge(evidence({ check }));
    expect([result.exitCode, result.correctness.correct]).toEqual([3, false]);
  });

  it('ties an acceptance run to a commit', () => {
    const dirty = { ...facts(acceptance), environment: { uncommittedChanges: true } };
    const result = judge(evidence({ facts: dirty }));
    expect(result.acceptanceRun).toBe(true);
    expect(result.validity.reasons.join()).toContain('cannot be tied to a commit');
  });
});
