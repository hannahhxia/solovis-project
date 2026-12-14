// M5-T05: what a report requires of the capture itself, beyond the answers:
// the planned arrivals, the server's own counters, bounded history reads, and
// which run may claim R2.
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { generateSeed } from '../../apps/api/src/persistence/seed/generate.ts';
import { historyPages } from '../../benchmarks/load/capture.ts';
import type { Exchange } from '../../benchmarks/load/dispatch.ts';
import { planReads, planWrites } from '../../benchmarks/load/plan.ts';
import { createWorkload } from '../../benchmarks/load/workload.ts';
import { captureEvidence } from '../../benchmarks/report/capture-evidence.ts';
import { claimFor, type RunFacts } from '../../benchmarks/report/judge.ts';
import { parseSeedManifest } from '../reference/manifest.ts';

const manifest = parseSeedManifest(generateSeed('demo').manifest);
const [RATE, WARMUP_START, WINDOW_START] = [4, 1_000n, 2_000_000_000n];

/** A small capture that is exactly what its parameters describe. */
function captured() {
  const workload = createWorkload(manifest);
  const schedule = [
    ...planReads(workload, RATE, 0, WARMUP_START, RATE),
    ...planReads(workload, 2 * RATE, RATE, WINDOW_START, RATE),
    ...planWrites([workload.edit(0), workload.edit(1)], 3 * RATE, WINDOW_START),
  ];
  const requests = schedule.map(({ seq, method, path, actor, intent, due }): Exchange => ({
    kind: 'request',
    seq,
    phase: seq < RATE ? 'warmup' : 'measured',
    method,
    path,
    actor,
    requestBody: intent === null ? null : JSON.stringify({ ...intent, expectedRevision: 0 }),
    due,
    start: due,
    end: due,
    status: 200,
    cacheControl: 'no-store',
    responseBody: '{}',
    startEvent: 2 * seq,
    endEvent: 2 * seq + 1,
  }));
  return {
    run: {
      profile: 'demo',
      edits: true,
      offeredRate: RATE,
      warmupSeconds: 1,
      warmupStart: String(WARMUP_START),
      windowSeconds: 2,
    },
    // Every request, and one history page.
    statuses: { '200': requests.length + 1 } as Record<string, number>,
    requests,
    schedule,
  };
}

function errors(spoil: (capture: ReturnType<typeof captured>) => void = () => {}) {
  const capture = captured();
  spoil(capture);
  const facts = {
    run: capture.run,
    server: { exitCode: 0, metrics: { statuses: capture.statuses } },
  } as unknown as RunFacts;
  return captureEvidence(facts, manifest, capture.requests, WINDOW_START, 1, capture.schedule);
}

const change = (requests: Exchange[], index: number, over: object) => {
  requests[index] = { ...(requests[index] as Exchange), ...over };
};

describe('what the capture must show', () => {
  it('accepts exactly the planned arrivals and the server counts', () => {
    expect(errors()).toEqual([]);
  });

  const schedule = 'capture does not match the deterministic workload schedule';
  const count = 'capture parameters do not describe the recorded arrivals';
  const counters = 'captured responses do not reconcile with server status counters';

  it.each<[string, string, (capture: ReturnType<typeof captured>) => void]>([
    [
      'another fixture',
      'manifest does not match the declared fixture',
      (c) => {
        c.run.profile = 'acceptance';
      },
    ],
    [
      'a missing arrival',
      count,
      (c) => {
        c.requests.pop();
        c.statuses = { '200': c.requests.length + 1 };
      },
    ],
    [
      'an altered saved schedule',
      schedule,
      (c) => {
        c.schedule.reverse();
      },
    ],
    [
      'a request that was not the planned one',
      schedule,
      (c) => {
        change(c.requests, 0, { path: '/v1/accounts/x/entitlements/y' });
      },
    ],
    [
      'a measured arrival marked as warm-up',
      schedule,
      (c) => {
        change(c.requests, RATE, { phase: 'warmup' });
      },
    ],
    [
      'a response the server did not count',
      counters,
      (c) => {
        c.statuses = { '200': c.requests.length };
      },
    ],
    [
      'an answer with no event order',
      'answered requests are missing event order',
      (c) => {
        change(c.requests, 0, { endEvent: undefined });
      },
    ],
  ])('rejects %s', (_name, message, spoil) => {
    expect(errors(spoil)).toContain(message);
  });
});

describe('who may claim R2', () => {
  it('only a live acceptance run that passed', () => {
    expect(claimFor(0, true, true, true)).toBe('meets R2 on this machine and workload');
    expect(claimFor(0, true, true, false)).toBe('saved evidence rechecks passed; no new R2 claim');
    expect(claimFor(0, false, true, true)).toContain('no R2 claim');
    expect(claimFor(0, false, false, true)).toContain('no throughput or latency claim');
    for (const code of [1, 2, 3]) expect(claimFor(code, true, true, true)).toBe('no claim');
  });
});

describe('reading history after a run', () => {
  async function against(next: (asked: number) => number | null) {
    let asked = 0;
    const server = http.createServer((_request, response) => {
      response.end(JSON.stringify({ items: [], nextBefore: next(++asked) }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    return historyPages(url, 3).finally(() => {
      server.closeAllConnections();
      server.close();
    });
  }

  it('follows an advancing cursor to the end', async () => {
    await expect(against((n) => (n < 3 ? 10 - n : null))).resolves.toHaveLength(3);
  });

  it('gives up on a cursor that does not advance, or on too many pages', async () => {
    await expect(against(() => 7)).rejects.toThrow('did not advance');
    await expect(against((n) => (n < 8 ? 100 - n : null))).rejects.toThrow('too many');
  });
});

describe('the command', () => {
  it.each([
    [['--judge', 'x', '--correctness-only'], 'cannot be combined'],
    [['--correctness-only', '--profile', 'demo', '--warmup', '0', '--duration', '1'], 'invalid'],
    [['--correctness-only', '--edits', 'off', '--warmup', '0', '--duration', '1'], 'invalid'],
  ])(
    'refuses %j',
    (args, message) => {
      const run = spawnSync(
        process.execPath,
        ['--import', './tests/support/ts-resolve.mjs', 'benchmarks/run.ts', ...args],
        { encoding: 'utf8', timeout: 20_000 },
      );
      expect([run.status, run.stderr.includes(message)]).toEqual([3, true]);
    },
    30_000,
  );
});
