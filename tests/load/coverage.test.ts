// M5-T02 and T05: which reads count as covering an edit, the fixed minima at
// their edges (D7 amendment), and the writer's rotation.
import { describe, expect, it } from 'vitest';
import { coverage } from '../../benchmarks/load/coverage.ts';
import type { Exchange } from '../../benchmarks/load/dispatch.ts';
import { createWorkload } from '../../benchmarks/load/workload.ts';
import { coverageShortfalls } from '../../benchmarks/report/judge.ts';
import { generateSeed } from '../../apps/api/src/persistence/seed/generate.ts';
import { parseSeedManifest, type SeedManifest } from '../reference/manifest.ts';

const MS = 1_000_000n;
const manifest = {
  accounts: [
    ['on_plan', 'a', 'pro'],
    ['elsewhere', 'b', 'free'],
  ],
} as unknown as SeedManifest;

let seq = 0;
const exchange = (
  path: string,
  startMs: number,
  endMs: number,
  body: object,
  over: Partial<Exchange> = {},
): Exchange => ({
  kind: 'request',
  phase: 'measured',
  seq: (seq += 1),
  method: 'GET',
  path,
  actor: null,
  requestBody: null,
  due: String(BigInt(startMs) * MS),
  start: String(BigInt(startMs) * MS),
  end: String(BigInt(endMs) * MS),
  status: 200,
  cacheControl: 'no-store',
  responseBody: JSON.stringify(body),
  ...over,
});
const read = (
  startMs: number,
  endMs: number,
  revision: number,
  account = 'on_plan',
  source = 'plan',
) =>
  exchange(`/v1/accounts/${account}/entitlements/k`, startMs, endMs, {
    type: 'integer',
    allowed: true,
    policyRevision: revision,
    explanation: { source },
  });
/** A plan edit in flight from 5000 to 5010 ms, which became revision 7. */
const edit = exchange(
  '/v1/plans/pro/grants/k',
  5000,
  5010,
  { changed: true, policyRevision: 7 },
  { method: 'PUT' },
);
const covered = (reads: Exchange[], windowEndMs = 60_000) =>
  coverage(manifest, reads, [edit], BigInt(windowEndMs) * MS).perEdit[0];

describe('the reads that cover an edit', () => {
  it('counts those completed within the second before it was sent', () => {
    expect(covered([read(3990, 3999, 6), read(3990, 4000, 6), read(4900, 4999, 6)])).toMatchObject({
      before: 2,
    });
  });

  it('counts those started within the second after, showing the new revision', () => {
    const reads = [
      read(5011, 5012, 7),
      read(6010, 6011, 7),
      read(6011, 6012, 7),
      read(5011, 5012, 6),
    ];
    expect(covered(reads)).toMatchObject({ after: 2 });
  });

  it('counts those in flight together with it', () => {
    const reads = [
      read(4990, 5000, 6),
      read(5010, 5020, 7),
      read(4990, 4999, 6),
      read(5011, 5012, 7),
    ];
    expect(covered(reads)).toMatchObject({ during: 2, sawBoth: true });
  });

  it('leaves out other accounts, override decisions and reads started in the drain', () => {
    expect(covered([read(5001, 5002, 7, 'elsewhere')])).toMatchObject({ during: 0 });
    expect(covered([read(5001, 5002, 7, 'on_plan', 'override')])).toMatchObject({ during: 0 });
    expect(covered([read(5001, 5002, 7)], 5001)).toMatchObject({ during: 0 });
  });
});

describe('the fixed minima', () => {
  const combos = Object.fromEntries(
    ['boolean', 'integer', 'enum'].flatMap((type) =>
      ['plan/allowed', 'override/allowed', 'override/denied', 'default/denied'].map((d) => [
        `${type}/${d}`,
        10,
      ]),
    ),
  );
  const enough = { readsOverlapping: 10, editsWithOverlap: 3 };
  const found = (over: object) =>
    ({
      plan: enough,
      override: enough,
      decisionMix: combos,
      perEdit: [{ before: 50, after: 50 }],
      ...over,
    }) as unknown as ReturnType<typeof coverage>;

  it('are met exactly', () => {
    expect(coverageShortfalls(found({}), 1)).toEqual([]);
  });

  it.each([
    ['49 before', { perEdit: [{ before: 49, after: 50 }] }],
    ['49 after', { perEdit: [{ before: 50, after: 49 }] }],
    ['an unacknowledged edit', { perEdit: [] }],
    ['9 overlapping reads', { plan: { ...enough, readsOverlapping: 9 } }],
    ['2 overlapped edits', { override: { ...enough, editsWithOverlap: 2 } }],
    ['9 of one combination', { decisionMix: { ...combos, 'enum/default/denied': 9 } }],
  ])('are missed by %s', (_name, over) => {
    expect(coverageShortfalls(found(over), 1)).toHaveLength(1);
  });
});

describe('the workload', () => {
  const seed = parseSeedManifest(generateSeed('demo').manifest);

  it('rotates two entries through changes that are each real and possible', () => {
    const workload = createWorkload(seed);
    const state = new Map<string, string | null>(
      [...workload.seededTokens].map(([entry, token]) => [entry, token === null ? null : 'seeded']),
    );
    const seen = new Set<string>();
    for (let k = 0; k < 60; k += 1) {
      const { entry, method, path, fields, actor } = workload.edit(k);
      const current = state.get(entry) ?? null;
      const { reason: _, ...value } = fields;
      const next = method === 'POST' ? null : JSON.stringify(value);
      expect(next).not.toBe(current);
      expect(path).toBe(method === 'POST' ? `${entry}/remove` : entry);
      state.set(entry, next);
      const effect = 'effect' in value ? String(value['effect']) : 'plan';
      seen.add(
        `${method === 'POST' ? 'remove' : current === null ? 'create' : 'update'} ${effect}`,
      );
      expect([actor === null, 'reason' in fields]).toEqual([k % 3 === 2, k % 3 === 0]);
    }
    expect([...seen].sort()).toEqual([
      'create grant',
      'create plan',
      'remove plan',
      'update grant',
      'update plan',
      'update revoke',
    ]);
  });

  it('makes every fourth read a hot one, the same way each time', () => {
    const [one, two] = [createWorkload(seed), createWorkload(seed)];
    const pairs = Array.from({ length: 400 }, (_, i) => one.read(i));
    expect(pairs).toEqual(Array.from({ length: 400 }, (_, i) => two.read(i)));
    const hot = pairs.filter((_, i) => i % 4 === 0).map((p) => `${p.accountId} ${p.capabilityKey}`);
    // Five distinct pairs: the shared plan's accounts, the override and two controls.
    expect(new Set(hot).size).toBe(5);
  });
});
