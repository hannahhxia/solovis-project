/**
 * The seed manifest: a plain-JSON description of a freshly seeded database
 * (format version 1, documented in tests/reference/README.md). The reference
 * model has its own, independent reader; only the data format is shared.
 *
 * `validateSeed` holds the rules the database does not: identifiers, names,
 * capability definitions, references and capability-specific values.
 */
import { createHash } from 'node:crypto';
import { AccountSummary, Capability, Name, PlanSummary, type BenefitValue } from '@solovis/shared';
import { Value } from 'typebox/value';
import { isValidBenefit } from '../../domain/values.js';

export const MANIFEST_FORMAT = 'solovis-seed-manifest';
export const MANIFEST_FORMAT_VERSION = 1;

export interface SeedIdentity {
  readonly generatorVersion: string;
  readonly seed: number;
  readonly profile: string;
}

export type SeedOverride =
  | [accountId: string, capabilityKey: string, effect: 'grant', value: BenefitValue]
  | [accountId: string, capabilityKey: string, effect: 'revoke'];

/** A plan as seeded. An absent description is stored as SQL NULL. */
export interface SeedPlan {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
}

export interface SeedManifest {
  readonly format: typeof MANIFEST_FORMAT;
  readonly formatVersion: typeof MANIFEST_FORMAT_VERSION;
  readonly identity: SeedIdentity;
  readonly capabilities: Capability[];
  readonly plans: SeedPlan[];
  readonly accounts: [id: string, name: string, planId: string][];
  readonly planGrants: [planId: string, capabilityKey: string, value: BenefitValue][];
  readonly overrides: SeedOverride[];
}

export class InvalidSeedError extends Error {
  override readonly name = 'InvalidSeedError';
}

const ACCOUNT_ID = /^acct_(?!000000)\d{6}$/;

function require(condition: boolean, what: string): asserts condition {
  if (!condition) throw new InvalidSeedError(`Invalid seed: ${what}`);
}

function unique(seen: Set<string>, key: string, what: string): void {
  require(!seen.has(key), `duplicate ${what} ${key}`);
  seen.add(key);
}

const ROOT_KEYS = [
  'accounts',
  'capabilities',
  'format',
  'formatVersion',
  'identity',
  'overrides',
  'planGrants',
  'plans',
];

function validateHeader(manifest: SeedManifest): void {
  require(Object.keys(manifest).sort().join() === ROOT_KEYS.join(), 'root properties');
  require(manifest.format === MANIFEST_FORMAT, 'format');
  require(manifest.formatVersion === MANIFEST_FORMAT_VERSION, 'format version');
  const { generatorVersion, seed, profile, ...rest } = manifest.identity;
  require(Object.keys(rest).length === 0, 'identity properties');
  require(Value.Check(Name, generatorVersion), 'identity generator version');
  require(Value.Check(Name, profile), 'identity profile');
  require(Number.isSafeInteger(seed) && seed >= 0, 'identity seed');
}

export function validateSeed(manifest: SeedManifest): void {
  validateHeader(manifest);
  const capabilities = new Map<string, Capability>();
  for (const capability of manifest.capabilities) {
    require(Value.Check(Capability, capability), `capability ${capability.key}`);
    require(!capabilities.has(capability.key), `duplicate capability ${capability.key}`);
    capabilities.set(capability.key, capability);
  }
  const plans = new Set<string>();
  const planNames = new Set<string>();
  for (const plan of manifest.plans) {
    const summary = { description: null, ...plan };
    require(Value.Check(PlanSummary, summary), `plan ${plan.id}`);
    unique(plans, plan.id, 'plan');
    unique(planNames, plan.name, 'plan name');
  }
  const accounts = new Set<string>();
  for (const row of manifest.accounts) {
    require(row.length === 3, 'account tuple length');
    const [id, name, planId] = row;
    require(ACCOUNT_ID.test(id), `account ID ${id}`);
    require(Value.Check(AccountSummary, { id, name, planId }), `account ${id}`);
    require(plans.has(planId), `account ${id} names an unknown plan`);
    unique(accounts, id, 'account');
  }
  const benefit = (key: string, value: unknown, where: string): void => {
    const capability = capabilities.get(key);
    require(capability !== undefined, `${where} names an unknown capability`);
    require(isValidBenefit(capability, value), `${where} has a value of the wrong type`);
  };
  const grants = new Set<string>();
  for (const row of manifest.planGrants) {
    require(row.length === 3, 'grant tuple length');
    const [planId, key, value] = row;
    require(plans.has(planId), `grant names unknown plan ${planId}`);
    unique(grants, `${planId} ${key}`, 'grant');
    benefit(key, value, `grant ${planId} ${key}`);
  }
  const overrides = new Set<string>();
  for (const override of manifest.overrides) {
    const [accountId, key, effect] = override;
    require(accounts.has(accountId), `override names unknown account ${accountId}`);
    unique(overrides, `${accountId} ${key}`, 'override');
    if (effect === 'revoke') {
      require(override.length === 3 && capabilities.has(key), `revoke ${accountId} ${key}`);
    } else {
      require(effect === 'grant', `override effect ${accountId} ${key}`);
      require(override.length === 4, `grant tuple length ${accountId} ${key}`);
      benefit(key, override[3], `override ${accountId} ${key}`);
    }
  }
}

/** SHA-256 of the manifest's JSON, to identify a seed exactly. */
export function fingerprintSeed(manifest: SeedManifest): string {
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}
