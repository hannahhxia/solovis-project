/**
 * The deterministic request mix (D18 O25), chosen from the seed manifest only.
 * 25% of reads are on hot pairs (entries the writer edits, and controls). The
 * writer alternates between one plan grant and one override, and rotates each
 * through creating, changing, removing, granting and revoking.
 */
import type { SeedManifest } from '../../tests/reference/manifest.ts';

export interface Pair {
  readonly accountId: string;
  readonly capabilityKey: string;
}

export interface Edit {
  readonly kind: 'plan' | 'override';
  /** The entry's path, which identifies it and its token. */
  readonly entry: string;
  readonly method: 'PUT' | 'POST';
  /** The request path: the entry's, or its `/remove`. */
  readonly path: string;
  /** Every body field except the expected revision. */
  readonly fields: Readonly<Record<string, unknown>>;
  /** Sent as `X-Acting-As`, or nothing. */
  readonly actor: string | null;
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

export const WORKLOAD_SEED = 20261213;
/** The simulated identities the writer uses: the two the demo configures. */
export const ACTORS = ['demo-admin-1', 'demo-admin-2'] as const;

export function createWorkload(manifest: SeedManifest, seed = WORKLOAD_SEED) {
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

  const planEntry = `/v1/plans/${planId}/grants/${capabilityKey}`;
  const overrideEntry = `/v1/accounts/${third}/overrides/${capabilityKey}`;

  /** The plan grant starts present: change it, remove it, create it again. */
  const planStep = (turn: number): Record<string, unknown> | null =>
    [{ value: Number(base) + 1 }, null, { value: Number(base) + 2 }][turn % 3] ?? null;
  /** The override starts absent: grant, revoke, grant again, remove. */
  const overrideStep = (turn: number): Record<string, unknown> | null =>
    [{ effect: 'grant', value: 7 }, { effect: 'revoke' }, { effect: 'grant', value: 9 }, null][
      turn % 4
    ] ?? null;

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
      [planEntry, 0],
      [overrideEntry, null],
    ]),
    /** Edit number `k`: alternately the plan grant and the override. */
    edit(k: number): Edit {
      const kind = k % 2 === 0 ? 'plan' : 'override';
      const entry = kind === 'plan' ? planEntry : overrideEntry;
      const step = (kind === 'plan' ? planStep : overrideStep)(Math.floor(k / 2));
      // A third of the edits give an identity and a reason, a third only an
      // identity and a third neither.
      const actor = k % 3 === 2 ? null : ACTORS[k % 3 === 0 ? 0 : 1];
      const reason = k % 3 === 0 ? { reason: `benchmark edit ${String(k)}` } : {};
      return {
        kind,
        entry,
        method: step === null ? 'POST' : 'PUT',
        path: step === null ? `${entry}/remove` : entry,
        fields: { ...step, ...reason },
        actor,
      };
    },
  };
}
