/**
 * The deterministic request mix (D18 O25), chosen from the seed manifest only.
 * 25% of reads are on hot pairs (entries the writer edits, and controls).
 */
import type { SeedManifest } from '../../tests/reference/manifest.ts';

export interface Pair {
  readonly accountId: string;
  readonly capabilityKey: string;
}

export interface Edit {
  readonly kind: 'plan' | 'override';
  readonly path: string;
  /** Body for this edit, given the entry's current token (`null` if absent). */
  body(expectedRevision: number | null): object;
}

/** Small seeded generator (mulberry32), so a run's requests can be repeated. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`the seed has no ${what}`);
  return value;
}

export function createWorkload(manifest: SeedManifest, seed = 20261213) {
  const integers = new Set(
    manifest.capabilities.filter((c) => c.type === 'integer').map((c) => c.key),
  );
  const [planId, capabilityKey, base] = required(
    manifest.planGrants.find(([, key]) => integers.has(key)),
    'integer plan grant',
  );
  const overridden = new Set(manifest.overrides.map(([account, key]) => `${account} ${key}`));
  const plain = manifest.accounts.filter(
    ([id, , plan]) => plan === planId && !overridden.has(`${id} ${capabilityKey}`),
  );
  const [first, second, third] = [
    required(plain[0], 'account on the edited plan'),
    required(plain[1], 'second account on the edited plan'),
    required(plain[2], 'third account on the edited plan'),
  ].map(([id]) => id) as [string, string, string];
  const otherPlan = required(
    manifest.accounts.find(([, , plan]) => plan !== planId),
    'account on another plan',
  )[0];
  const otherKey = required(
    manifest.capabilities.find((c) => c.key !== capabilityKey),
    'second capability',
  ).key;

  const hot: readonly Pair[] = [
    { accountId: first, capabilityKey },
    { accountId: third, capabilityKey },
    { accountId: second, capabilityKey },
    { accountId: third, capabilityKey },
    { accountId: first, capabilityKey: otherKey },
    { accountId: otherPlan, capabilityKey },
  ];

  const next = random(seed);
  const pick = <T>(items: readonly T[]): T =>
    required(items[Math.floor(next() * items.length)], 'item');
  let hotCount = 0;

  return {
    /** The pair for read number `index`: every fourth one is hot. */
    read(index: number): Pair {
      if (index % 4 === 0) return required(hot[hotCount++ % hot.length], 'hot pair');
      return {
        accountId: pick(manifest.accounts)[0],
        capabilityKey: pick(manifest.capabilities).key,
      };
    },
    /** The entries the writer changes, with their seeded tokens. */
    seededTokens: new Map<string, number | null>([
      [`/v1/plans/${planId}/grants/${capabilityKey}`, 0],
      [`/v1/accounts/${third}/overrides/${capabilityKey}`, null],
    ]),
    /** Edit number `k`: alternately the plan grant and the override. */
    edit(k: number): Edit {
      const turn = Math.floor(k / 2);
      if (k % 2 === 0) {
        return {
          kind: 'plan',
          path: `/v1/plans/${planId}/grants/${capabilityKey}`,
          body: (expectedRevision) => ({
            value: Number(base) + 1 + (turn % 2),
            expectedRevision,
          }),
        };
      }
      return {
        kind: 'override',
        path: `/v1/accounts/${third}/overrides/${capabilityKey}`,
        body: (expectedRevision) =>
          turn % 2 === 0
            ? { effect: 'grant', value: 7 + turn, expectedRevision }
            : { effect: 'revoke', expectedRevision },
      };
    },
  };
}
