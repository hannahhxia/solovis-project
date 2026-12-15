/**
 * Deterministic seed data (D13, D18, O26). The same profile and generator
 * version always give the same bytes: no clock, no `Math.random`.
 *
 * The demo profile is written to make sense to a person: its plans step up from
 * Free to Enterprise, and its overrides add to or take from what a plan gives.
 * The acceptance profile is generated for load and is not meant to be read.
 *
 * Alongside the manifest, `fixtures` names the accounts the tests, the demo and
 * the benchmark aim at. It is not part of the database.
 */
import type { BenefitValue, Capability } from '@solovis/shared';
import {
  MANIFEST_FORMAT,
  MANIFEST_FORMAT_VERSION,
  type SeedManifest,
  type SeedOverride,
} from './manifest.js';

/** Per profile, so that changing the demo leaves the benchmark’s data as it was. */
export const GENERATOR_VERSIONS = { demo: '3', acceptance: '1' } as const;
export const SEED = 20261213;

export const PROFILES = {
  demo: { plans: 3, capabilities: 9, grants: 19, accounts: 40, overrides: 24 },
  acceptance: { plans: 5, capabilities: 50, grants: 125, accounts: 100_000, overrides: 20_000 },
} as const;
export type Profile = keyof typeof PROFILES;

export interface PolicyPair {
  readonly accountId: string;
  readonly capabilityKey: string;
}

export interface SeedFixtures {
  /** A plan grant that the benchmark edits. */
  readonly hotPlanId: string;
  readonly hotCapabilityKey: string;
  /** Accounts on the hot plan that inherit the hot grant. */
  readonly sharingAccountIds: readonly string[];
  /** An account on the hot plan whose override beats the hot grant. */
  readonly overriddenAccountId: string;
  /** Untouched by edits to the hot grant: another plan and another capability. */
  readonly control: PolicyPair;
  readonly cases: {
    readonly planGrant: PolicyPair;
    readonly overrideGrant: PolicyPair;
    readonly overrideRevoke: PolicyPair;
    readonly defaultDeny: PolicyPair;
    readonly zeroGrant: PolicyPair;
  };
  /** One account showing, for each type, an override grant, a revoke and nothing at all. */
  readonly byType: Readonly<
    Record<Capability['type'], Readonly<Record<'grant' | 'revoke' | 'absent', PolicyPair>>>
  >;
}

export interface Seed {
  readonly manifest: SeedManifest;
  readonly fixtures: SeedFixtures;
}

/** Mulberry32: small, fast, and exact 32-bit arithmetic on every platform. */
function random(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

const at = <T>(items: readonly T[], index: number): T => {
  const item = items[index % items.length];
  if (item === undefined) throw new Error('empty list');
  return item;
};

const PLAN_IDS = ['free', 'pro', 'enterprise', 'starter', 'business'];
const PLAN_NAMES = ['Free', 'Pro', 'Enterprise', 'Starter', 'Business'];
const DEMO_CAPABILITIES: [string, Capability['type'], string, string[]?][] = [
  ['reports.export', 'boolean', 'Export reports'],
  ['api.access', 'boolean', 'Use the public API'],
  ['sso.enabled', 'boolean', 'Single sign-on'],
  ['portfolios.max', 'integer', 'Portfolios allowed'],
  ['users.max', 'integer', 'Named users allowed'],
  ['exports.monthly', 'integer', 'Exports included each month'],
  ['support.tier', 'enum', 'Support level', ['community', 'standard', 'priority']],
  ['data.refresh', 'enum', 'Data refresh cadence', ['daily', 'hourly', 'realtime']],
  ['region.hosting', 'enum', 'Hosting region', ['us', 'eu', 'apac']],
];
const DEMO_PLAN_DESCRIPTIONS: Readonly<Record<string, string>> = {
  free: 'A no-cost way for a small team to try portfolio tracking before committing.',
  pro: 'For growing investment teams that report regularly and need up-to-date data.',
  enterprise:
    'For large institutions managing many portfolios and connecting them to their own systems.',
};
/** Each plan gives at least what the one before it gives. */
const DEMO_GRANTS: Readonly<Record<string, Readonly<Record<string, BenefitValue>>>> = {
  free: {
    'portfolios.max': 3,
    'users.max': 3,
    'support.tier': 'community',
    'data.refresh': 'daily',
  },
  pro: {
    'portfolios.max': 25,
    'exports.monthly': 100,
    'users.max': 10,
    'reports.export': true,
    'support.tier': 'standard',
    'data.refresh': 'hourly',
  },
  enterprise: {
    'portfolios.max': 500,
    'exports.monthly': 1000,
    'users.max': 250,
    'reports.export': true,
    'api.access': true,
    'sso.enabled': true,
    'support.tier': 'priority',
    'data.refresh': 'realtime',
    'region.hosting': 'us',
  },
};
/** What the per-type example account is given on top of the Free plan. */
const DEMO_EXAMPLE_GRANTS: Readonly<Record<string, BenefitValue>> = {
  'reports.export': true,
  'portfolios.max': 10,
  'support.tier': 'priority',
};
const DEMO_SMALLEST_LIMITS: Readonly<Record<string, number>> = {
  'portfolios.max': 10,
  'exports.monthly': 25,
  'users.max': 5,
};
const FIRST = ['Alder', 'Birch', 'Cedar', 'Delta', 'Ember', 'Fjord', 'Granite', 'Harbor'];
const SECOND = ['Capital', 'Partners', 'Advisors', 'Holdings', 'Foundation', 'Trust'];
const KINDS = ['boolean', 'integer', 'enum'] as const;

function capabilitiesFor(profile: Profile): Capability[] {
  if (profile === 'demo') {
    return DEMO_CAPABILITIES.map(([key, type, description, options]) =>
      type === 'enum'
        ? { key, type, enumOptions: options ?? [], description }
        : { key, type, enumOptions: null, description },
    );
  }
  return Array.from({ length: PROFILES[profile].capabilities }, (_, index) => {
    const type = at(KINDS, index);
    const key = `${type}.${String(index + 1).padStart(2, '0')}`;
    return type === 'enum'
      ? { key, type, enumOptions: ['bronze', 'silver', 'gold', 'platinum'], description: null }
      : { key, type, enumOptions: null, description: null };
  });
}

function valueFor(capability: Capability, next: (below: number) => number): BenefitValue {
  if (capability.type === 'boolean') return true;
  if (capability.type === 'integer') return next(10) === 0 ? 0 : 1 + next(1000);
  return at(capability.enumOptions, next(capability.enumOptions.length));
}

/** More than the plan gives, or `undefined` when there is nothing to add. */
function demoUpgrade(
  capability: Capability,
  given: BenefitValue | undefined,
): BenefitValue | undefined {
  if (capability.type === 'boolean') return given === undefined ? true : undefined;
  if (capability.type === 'integer') {
    const smallest = DEMO_SMALLEST_LIMITS[capability.key] ?? 1;
    return Math.max(smallest, typeof given === 'number' ? given * 2 : 0);
  }
  // Regions are alternatives, not steps: give another one.
  if (capability.key === 'region.hosting') return given === 'eu' ? 'apac' : 'eu';
  // The other demo options are listed from least to most.
  return capability.enumOptions[capability.enumOptions.indexOf(String(given)) + 1];
}

export const accountId = (sequence: number): string => `acct_${String(sequence).padStart(6, '0')}`;

export function generateSeed(profile: Profile): Seed {
  const size = PROFILES[profile];
  const next = random(SEED);
  const capabilities = capabilitiesFor(profile);
  const demo = profile === 'demo';
  const plans = PLAN_IDS.slice(0, size.plans).map((id, index) => {
    const plan = { id, name: at(PLAN_NAMES, index) };
    const description = demo ? DEMO_PLAN_DESCRIPTIONS[id] : undefined;
    return description === undefined ? plan : { ...plan, description };
  });
  const keyOfType = (type: Capability['type'], nth: number): string =>
    at(
      capabilities.filter((capability) => capability.type === type),
      nth,
    ).key;

  // Fixed by construction, so every profile has the cases the tests need.
  const hotPlanId = 'pro';
  const controlPlanId = 'free';
  const hotCapabilityKey = keyOfType('integer', 0);
  // The demo's zero is monthly exports, which its Free plan does not include.
  const zeroCapabilityKey = keyOfType('integer', demo ? 2 : 1);
  // Something the control plan grants: the demo's Free plan grants no feature.
  const controlCapabilityKey = demo ? keyOfType('enum', 0) : keyOfType('boolean', 0);
  const revokedCapabilityKey = keyOfType('enum', 0);
  const deniedCapabilityKey = keyOfType('boolean', 1);

  const grants = new Map<string, BenefitValue>();
  const grant = (planId: string, key: string, value: BenefitValue) =>
    grants.set(`${planId} ${key}`, value);
  if (demo) {
    // Written out in full, so the generator below adds nothing to them.
    for (const [planId, values] of Object.entries(DEMO_GRANTS)) {
      for (const [key, value] of Object.entries(values)) grant(planId, key, value);
    }
  } else {
    grant(hotPlanId, hotCapabilityKey, 25);
    grant(hotPlanId, zeroCapabilityKey, 0);
    // The first enum option: any member will do for a grant that gets revoked.
    grant(hotPlanId, revokedCapabilityKey, 'bronze');
    grant(controlPlanId, controlCapabilityKey, true);
  }

  // Account 6 shows one case of each kind per type, on a plan that does not
  // grant the capabilities it is meant to lack.
  const matrixPlanId = demo ? 'free' : 'enterprise';
  const matrixKeys = KINDS.map((type) => ({
    type,
    grant: keyOfType(type, 0),
    revoke: keyOfType(type, 1),
    absent: keyOfType(type, 2),
  }));
  const reserved = new Set([
    `${hotPlanId} ${deniedCapabilityKey}`,
    ...matrixKeys.map(({ absent }) => `${matrixPlanId} ${absent}`),
  ]);
  while (grants.size < size.grants) {
    const planId = at(plans, next(plans.length)).id;
    const capability = at(capabilities, next(capabilities.length));
    const name = `${planId} ${capability.key}`;
    if (!reserved.has(name) && !grants.has(name)) {
      grant(planId, capability.key, valueFor(capability, next));
    }
  }

  // Accounts 1–3 inherit the hot grant, 4 overrides it, 5 is the control, 6 is
  // the per-type example.
  const fixedPlans = [hotPlanId, hotPlanId, hotPlanId, hotPlanId, controlPlanId, matrixPlanId];
  // The demo also shows a limit set to zero for one account, as when pausing it.
  if (demo) fixedPlans.push(hotPlanId);
  const accounts = Array.from({ length: size.accounts }, (_, index): [string, string, string] => {
    const sequence = index + 1;
    const name = `${at(FIRST, next(FIRST.length))} ${at(SECOND, next(SECOND.length))} ${String(sequence)}`;
    const planId = fixedPlans[index] ?? at(plans, next(plans.length)).id;
    return [accountId(sequence), name, planId];
  });

  const overrides = new Map<string, SeedOverride>();
  const override = (entry: SeedOverride) => overrides.set(`${entry[0]} ${entry[1]}`, entry);
  override([accountId(4), hotCapabilityKey, 'grant', 100]);
  override([accountId(1), revokedCapabilityKey, 'revoke']);
  override([accountId(2), deniedCapabilityKey, 'grant', true]);
  if (demo) override([accountId(7), zeroCapabilityKey, 'grant', 0]);
  for (const { grant: granted, revoke } of matrixKeys) {
    const capability = capabilities.find((item) => item.key === granted);
    if (capability === undefined) throw new Error('missing capability');
    const value = demo ? DEMO_EXAMPLE_GRANTS[granted] : valueFor(capability, next);
    if (value === undefined) throw new Error('missing example value');
    override([accountId(6), granted, 'grant', value]);
    override([accountId(6), revoke, 'revoke']);
  }
  // Accounts 1–6 get no random overrides, so what they demonstrate stays put.
  while (overrides.size < size.overrides) {
    const id = accountId(7 + next(size.accounts - 6));
    const capability = at(capabilities, next(capabilities.length));
    if (overrides.has(`${id} ${capability.key}`)) continue;
    const revoke = next(10) < 3;
    if (!demo) {
      override(
        revoke
          ? [id, capability.key, 'revoke']
          : [id, capability.key, 'grant', valueFor(capability, next)],
      );
      continue;
    }
    const planId = accounts.find(([account]) => account === id)?.[2] ?? '';
    const given = grants.get(`${planId} ${capability.key}`);
    if (revoke) {
      // Only something the plan gives can be taken away.
      if (given !== undefined) override([id, capability.key, 'revoke']);
      continue;
    }
    const more = demoUpgrade(capability, given);
    if (more !== undefined) override([id, capability.key, 'grant', more]);
  }

  const manifest: SeedManifest = {
    format: MANIFEST_FORMAT,
    formatVersion: MANIFEST_FORMAT_VERSION,
    identity: { generatorVersion: GENERATOR_VERSIONS[profile], seed: SEED, profile },
    capabilities,
    plans,
    accounts,
    planGrants: [...grants].map(([name, value]) => {
      const [planId = '', key = ''] = name.split(' ');
      return [planId, key, value];
    }),
    overrides: [...overrides.values()],
  };

  const fixtures: SeedFixtures = {
    hotPlanId,
    hotCapabilityKey,
    sharingAccountIds: [accountId(1), accountId(2), accountId(3)],
    overriddenAccountId: accountId(4),
    control: { accountId: accountId(5), capabilityKey: controlCapabilityKey },
    cases: {
      planGrant: { accountId: accountId(3), capabilityKey: hotCapabilityKey },
      overrideGrant: { accountId: accountId(2), capabilityKey: deniedCapabilityKey },
      overrideRevoke: { accountId: accountId(1), capabilityKey: revokedCapabilityKey },
      defaultDeny: { accountId: accountId(3), capabilityKey: deniedCapabilityKey },
      // In the demo the zero is account 7’s own override; no demo plan grants one.
      zeroGrant: { accountId: accountId(demo ? 7 : 3), capabilityKey: zeroCapabilityKey },
    },
    byType: Object.fromEntries(
      matrixKeys.map(({ type, grant: granted, revoke, absent }) => [
        type,
        {
          grant: { accountId: accountId(6), capabilityKey: granted },
          revoke: { accountId: accountId(6), capabilityKey: revoke },
          absent: { accountId: accountId(6), capabilityKey: absent },
        },
      ]),
    ) as SeedFixtures['byType'],
  };
  return { manifest, fixtures };
}
