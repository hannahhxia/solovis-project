/**
 * Seed manifest: the plain-JSON description of a freshly seeded policy (M1-T02,
 * O26). Written from D2, D3 and D13; see README.md for the format. A seed
 * generator writes it; the reference model reads it.
 */
import { readFileSync } from 'node:fs';
import type { BenefitValue, Capability } from '@solovis/shared';

export const MANIFEST_FORMAT = 'solovis-seed-manifest';
export const MANIFEST_FORMAT_VERSION = 1;

export interface SeedIdentity {
  generatorVersion: string;
  seed: number;
  profile: string;
}

export interface ManifestPlan {
  id: string;
  name: string;
  description?: string;
}
export type ManifestAccount = [accountId: string, name: string, planId: string];
export type ManifestPlanGrant = [planId: string, capabilityKey: string, value: BenefitValue];
export type ManifestOverride =
  | [accountId: string, capabilityKey: string, effect: 'grant', value: BenefitValue]
  | [accountId: string, capabilityKey: string, effect: 'revoke'];

export interface SeedManifest {
  format: typeof MANIFEST_FORMAT;
  formatVersion: typeof MANIFEST_FORMAT_VERSION;
  identity: SeedIdentity;
  capabilities: Capability[];
  plans: ManifestPlan[];
  accounts: ManifestAccount[];
  planGrants: ManifestPlanGrant[];
  overrides: ManifestOverride[];
}

export class ManifestError extends Error {
  override name = 'ManifestError';
}

const IDENTIFIER = /^[a-z0-9][a-z0-9._-]{0,127}$/;

export function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER.test(value);
}

/** Well-formed text without NUL, at most `max` code points. */
export function isPlainText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.isWellFormed() &&
    !value.includes('\u0000') &&
    [...value].length <= max
  );
}

function isNonblank(value: unknown, max: number): value is string {
  return isPlainText(value, max) && value.trim() !== '';
}

/** A value some capability could accept: true, a safe integer from 0, or an option string. */
export function isBenefitValue(value: unknown): value is BenefitValue {
  if (value === true) return true;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 && !Object.is(value, -0);
  }
  return isNonblank(value, 128);
}

/** Whether this capability accepts the value. Enum options are unordered. */
export function fitsCapability(capability: Capability, value: BenefitValue): boolean {
  switch (capability.type) {
    case 'boolean':
      return value === true;
    case 'integer':
      return typeof value === 'number';
    case 'enum':
      return typeof value === 'string' && capability.enumOptions.includes(value);
  }
}

function fail(path: string, message: string): never {
  throw new ManifestError(`${path}: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An object with exactly these properties. */
function record(value: unknown, path: string, keys: string[]): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'must be an object');
  const actual = Object.keys(value);
  if (actual.length !== keys.length || !keys.every((key) => actual.includes(key))) {
    fail(path, `must have exactly the properties ${keys.join(', ')}`);
  }
  return value;
}

function list<T>(value: unknown, path: string, item: (entry: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) fail(path, 'must be an array');
  return value.map((entry: unknown, index) => item(entry, `${path}/${String(index)}`));
}

function tuple(value: unknown, path: string, ...lengths: number[]): unknown[] {
  if (!Array.isArray(value) || !lengths.includes(value.length)) {
    fail(path, `must be an array of length ${lengths.join(' or ')}`);
  }
  return value;
}

function identifier(value: unknown, path: string): string {
  return isIdentifier(value) ? value : fail(path, 'must be a lowercase identifier');
}

function nonblank(value: unknown, path: string, max: number): string {
  return isNonblank(value, max)
    ? value
    : fail(path, `must be nonblank text of at most ${String(max)} characters`);
}

function unique(seen: Set<string>, key: string, path: string): void {
  if (seen.has(key)) fail(path, 'is a duplicate');
  seen.add(key);
}

function capability(input: unknown, path: string): Capability {
  const entry = record(input, path, ['key', 'type', 'enumOptions', 'description']);
  const key = identifier(entry['key'], `${path}/key`);
  const { type, enumOptions, description } = entry;
  if (description !== null && !isPlainText(description, 1000)) {
    fail(`${path}/description`, 'must be null or text of at most 1000 characters');
  }
  if (type === 'boolean' || type === 'integer') {
    if (enumOptions !== null) fail(`${path}/enumOptions`, 'must be null unless type is enum');
    return { key, type, enumOptions, description };
  }
  if (type !== 'enum') fail(`${path}/type`, 'must be boolean, integer or enum');
  const seen = new Set<string>();
  const options = list(enumOptions, `${path}/enumOptions`, (option, at) => {
    const text = nonblank(option, at, 128);
    unique(seen, text, at);
    return text;
  });
  if (options.length === 0) fail(`${path}/enumOptions`, 'must not be empty');
  return { key, type, enumOptions: options, description };
}

/** Validate parsed JSON. Throws `ManifestError` at the first problem. */
export function parseSeedManifest(input: unknown): SeedManifest {
  const root = record(input, '', [
    'format',
    'formatVersion',
    'identity',
    'capabilities',
    'plans',
    'accounts',
    'planGrants',
    'overrides',
  ]);
  if (root['format'] !== MANIFEST_FORMAT) fail('/format', `must be ${MANIFEST_FORMAT}`);
  if (root['formatVersion'] !== MANIFEST_FORMAT_VERSION) {
    fail('/formatVersion', `must be ${String(MANIFEST_FORMAT_VERSION)}`);
  }

  const rawIdentity = record(root['identity'], '/identity', [
    'generatorVersion',
    'seed',
    'profile',
  ]);
  const seed = rawIdentity['seed'];
  if (typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0) {
    fail('/identity/seed', 'must be a non-negative safe integer');
  }
  const identity: SeedIdentity = {
    generatorVersion: nonblank(rawIdentity['generatorVersion'], '/identity/generatorVersion', 200),
    seed,
    profile: nonblank(rawIdentity['profile'], '/identity/profile', 200),
  };

  const capabilities = new Map<string, Capability>();
  const capabilityList = list(root['capabilities'], '/capabilities', (entry, path) => {
    const parsed = capability(entry, path);
    if (capabilities.has(parsed.key)) fail(path, 'is a duplicate');
    capabilities.set(parsed.key, parsed);
    return parsed;
  });

  const planIds = new Set<string>();
  const planNames = new Set<string>();
  const plans = list(root['plans'], '/plans', (entry, path): ManifestPlan => {
    const described = isRecord(entry) && Object.hasOwn(entry, 'description');
    const plan = record(entry, path, described ? ['id', 'name', 'description'] : ['id', 'name']);
    const id = identifier(plan['id'], `${path}/id`);
    const name = nonblank(plan['name'], `${path}/name`, 200);
    unique(planIds, id, `${path}/id`);
    unique(planNames, name, `${path}/name`);
    if (!described) return { id, name };
    return { id, name, description: nonblank(plan['description'], `${path}/description`, 1000) };
  });

  const planReference = (value: unknown, path: string): string => {
    const id = identifier(value, path);
    return planIds.has(id) ? id : fail(path, `names unknown plan ${id}`);
  };
  const capabilityReference = (value: unknown, path: string): Capability =>
    capabilities.get(identifier(value, path)) ?? fail(path, 'names an unknown capability');
  const grantValue = (target: Capability, value: unknown, path: string): BenefitValue =>
    isBenefitValue(value) && fitsCapability(target, value)
      ? value
      : fail(path, `is not a valid ${target.type} value for ${target.key}`);

  const accountIds = new Set<string>();
  const accounts = list(root['accounts'], '/accounts', (entry, path): ManifestAccount => {
    const [rawId, rawName, rawPlan] = tuple(entry, path, 3);
    const id = identifier(rawId, `${path}/0`);
    unique(accountIds, id, `${path}/0`);
    return [id, nonblank(rawName, `${path}/1`, 200), planReference(rawPlan, `${path}/2`)];
  });

  // Identifiers cannot contain a space, so it separates composite keys safely.
  const grantKeys = new Set<string>();
  const planGrants = list(root['planGrants'], '/planGrants', (entry, path): ManifestPlanGrant => {
    const [rawPlan, rawKey, rawValue] = tuple(entry, path, 3);
    const planId = planReference(rawPlan, `${path}/0`);
    const target = capabilityReference(rawKey, `${path}/1`);
    unique(grantKeys, `${planId} ${target.key}`, path);
    return [planId, target.key, grantValue(target, rawValue, `${path}/2`)];
  });

  const overrideKeys = new Set<string>();
  const overrides = list(root['overrides'], '/overrides', (entry, path): ManifestOverride => {
    const parts = tuple(entry, path, 3, 4);
    const [rawAccount, rawKey, effect, rawValue] = parts;
    const accountId = identifier(rawAccount, `${path}/0`);
    if (!accountIds.has(accountId)) fail(`${path}/0`, `names unknown account ${accountId}`);
    const target = capabilityReference(rawKey, `${path}/1`);
    unique(overrideKeys, `${accountId} ${target.key}`, path);
    if (effect === 'revoke') {
      if (parts.length !== 3) fail(path, 'a revoke carries no value');
      return [accountId, target.key, effect];
    }
    if (effect !== 'grant') fail(`${path}/2`, 'must be grant or revoke');
    if (parts.length !== 4) fail(path, 'a grant needs a value');
    return [accountId, target.key, effect, grantValue(target, rawValue, `${path}/3`)];
  });

  return {
    format: MANIFEST_FORMAT,
    formatVersion: MANIFEST_FORMAT_VERSION,
    identity,
    capabilities: capabilityList,
    plans,
    accounts,
    planGrants,
    overrides,
  };
}

export function readSeedManifest(file: string | URL): SeedManifest {
  return parseSeedManifest(JSON.parse(readFileSync(file, 'utf8')));
}
