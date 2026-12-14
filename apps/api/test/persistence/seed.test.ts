import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/persistence/connection.js';
import { applyMigrations } from '../../src/persistence/migrate.js';
import { generateSeed, type Profile } from '../../src/persistence/seed/generate.js';
import { insertSeed } from '../../src/persistence/seed/insert.js';
import {
  InvalidSeedError,
  fingerprintSeed,
  validateSeed,
  type SeedManifest,
} from '../../src/persistence/seed/manifest.js';

const directory = mkdtempSync(path.join(tmpdir(), 'entitlements-seed-'));
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function fresh(name: string) {
  const db = openDatabase(path.join(directory, name), { create: true });
  applyMigrations(db);
  return db;
}

// Pinned: a change here is a new seed and needs a new GENERATOR_VERSION.
const EXPECTED: [Profile, string, Record<string, number>][] = [
  [
    'demo',
    '3e3f561739d2cfb9f9b5610db6a9c6d6d1ce480e31bee25b1e204a5380778b1d',
    { plans: 3, capabilities: 9, accounts: 40, plan_grants: 16, account_overrides: 24 },
  ],
  [
    'acceptance',
    '292e94bc13b68b2194911e8eaba206a4e77d5fad80f9c06577958341ef6fabe2',
    { plans: 5, capabilities: 50, accounts: 100_000, plan_grants: 125, account_overrides: 20_000 },
  ],
];

describe.each(EXPECTED)('%s profile', (profile, fingerprint, counts) => {
  let db: ReturnType<typeof fresh>;
  const { manifest, fixtures } = generateSeed(profile);

  beforeAll(() => {
    db = fresh(`${profile}.sqlite3`);
    insertSeed(db, manifest);
  });
  afterAll(() => {
    db.close();
  });

  const count = (table: string) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();

  it('is the same every time', () => {
    expect(fingerprintSeed(manifest)).toBe(fingerprint);
    expect(generateSeed(profile)).toStrictEqual({ manifest, fixtures });
  });

  it('holds the planned rows, at revision 0 with no history (I4, I5)', () => {
    for (const [table, expected] of Object.entries(counts)) expect(count(table)).toBe(expected);
    expect(count('policy_history')).toBe(0);
    for (const table of ['plan_grants', 'account_overrides']) {
      expect(db.prepare(`SELECT max(revision) FROM ${table}`).pluck().get()).toBe(0);
    }
    expect(db.pragma('foreign_key_check')).toStrictEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('has every type, zero, grants and revokes', () => {
    const types = new Map(manifest.capabilities.map((c) => [c.key, c.type]));
    const seen = new Set([
      ...manifest.planGrants.map(([, key]) => `plan ${types.get(key) ?? ''}`),
      ...manifest.overrides.map(([, key, effect]) => `${effect} ${types.get(key) ?? ''}`),
    ]);
    for (const source of ['plan', 'grant', 'revoke']) {
      for (const type of ['boolean', 'integer', 'enum'])
        expect(seen).toContain(`${source} ${type}`);
    }
    expect(manifest.planGrants.some(([, , value]) => value === 0)).toBe(true);
    expect(manifest.overrides.some((o) => o[2] === 'grant' && o[3] === 0)).toBe(true);
  });

  it('refuses to seed a database that already has data', () => {
    expect(() => insertSeed(db, manifest)).toThrow(InvalidSeedError);
  });
});

describe('seed validation', () => {
  const { manifest } = generateSeed('demo');
  const change = (patch: Partial<SeedManifest>): SeedManifest => ({ ...manifest, ...patch });
  const [plan = { id: '', name: '' }] = manifest.plans;
  const enumKey = 'support.tier';

  it.each<[string, Partial<SeedManifest>]>([
    ['a bad plan ID', { plans: [...manifest.plans, { id: 'Bad ID', name: 'X' }] }],
    ['a blank name', { plans: [...manifest.plans, { id: 'x', name: '  ' }] }],
    ['a repeated plan name', { plans: [...manifest.plans, { id: 'x', name: plan.name }] }],
    ['a repeated account', { accounts: [...manifest.accounts, ...manifest.accounts.slice(0, 1)] }],
    ['account zero', { accounts: [...manifest.accounts, ['acct_000000', 'Z', plan.id]] }],
    ['an unknown plan', { accounts: [...manifest.accounts, ['acct_900000', 'Z', 'nope']] }],
    [
      'a repeated grant',
      { planGrants: [...manifest.planGrants, ...manifest.planGrants.slice(0, 1)] },
    ],
    ['an empty enum value', { planGrants: [['pro', enumKey, '']] }],
    ['a value of the wrong type', { planGrants: [['pro', 'users.max', true]] }],
    ['an unknown capability', { overrides: [['acct_000001', 'nope', 'revoke']] }],
    ['an unknown account', { overrides: [['acct_999999', 'users.max', 'revoke']] }],
    [
      'repeated enum options',
      {
        capabilities: manifest.capabilities.map((c) =>
          c.type === 'enum' ? { ...c, enumOptions: ['a', 'a'] } : c,
        ),
      },
    ],
  ])('rejects %s', (_, patch) => {
    expect(() => {
      validateSeed(change(patch));
    }).toThrow(InvalidSeedError);
  });

  it('leaves an empty database when the seed is invalid or an insert fails', () => {
    const db = fresh('partial.sqlite3');
    const bad = change({ planGrants: [['pro', 'users.max', -1]] });
    expect(() => {
      insertSeed(db, bad);
    }).toThrow(InvalidSeedError);
    db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON account_overrides BEGIN SELECT RAISE(ABORT, 'stop'); END",
    );
    expect(() => {
      insertSeed(db, manifest);
    }).toThrow(/stop/);
    expect(db.prepare('SELECT count(*) FROM accounts').pluck().get()).toBe(0);
    db.close();
  });
});
