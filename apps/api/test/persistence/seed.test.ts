/** Seed profiles: deterministic, stored exactly as their manifest says, and all or nothing (I4, I5, M1-T05). */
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
  type SeedOverride,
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
    'fffc641098515b7b6d19991bf094fb42c8e21594087f74ad4d7ecc37213cd304',
    { plans: 3, capabilities: 9, accounts: 40, plan_grants: 19, account_overrides: 24 },
  ],
  [
    'acceptance',
    '93ba624894ab67bb725f5b6f2e7df9e7ad5fcbb3898598e760a3f8f859c20f53',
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

  it('stores exactly what the manifest says, table by table', () => {
    const rows = (sql: string) => db.prepare<[], unknown[]>(sql).raw().all();
    const sorted = (items: unknown[][]) => items.map((item) => JSON.stringify(item)).sort();
    expect(sorted(rows('SELECT id, name FROM plans'))).toStrictEqual(
      sorted(manifest.plans.map((p) => [p.id, p.name])),
    );
    expect(
      sorted(rows('SELECT key, type, enum_options, description FROM capabilities')),
    ).toStrictEqual(
      sorted(
        manifest.capabilities.map((c) => [
          c.key,
          c.type,
          c.enumOptions === null ? null : JSON.stringify(c.enumOptions),
          c.description,
        ]),
      ),
    );
    expect(sorted(rows('SELECT id, name, plan_id FROM accounts'))).toStrictEqual(
      sorted(manifest.accounts),
    );
    expect(sorted(rows('SELECT plan_id, capability_key, value FROM plan_grants'))).toStrictEqual(
      sorted(manifest.planGrants.map(([p, c, v]) => [p, c, JSON.stringify(v)])),
    );
    expect(
      sorted(rows('SELECT account_id, capability_key, effect, value FROM account_overrides')),
    ).toStrictEqual(
      sorted(
        manifest.overrides.map((o) => [
          o[0],
          o[1],
          o[2],
          o[2] === 'grant' ? JSON.stringify(o[3]) : null,
        ]),
      ),
    );
  });

  it('has fixtures that mean what their names say', () => {
    const planOf = new Map(manifest.accounts.map(([id, , planId]) => [id, planId]));
    const grants = new Set(manifest.planGrants.map(([p, c]) => `${p} ${c}`));
    const overrides = new Map(manifest.overrides.map((o) => [`${o[0]} ${o[1]}`, o[2]]));
    const { hotPlanId, hotCapabilityKey, sharingAccountIds, control } = fixtures;
    expect(grants).toContain(`${hotPlanId} ${hotCapabilityKey}`);
    expect(new Set(sharingAccountIds).size).toBeGreaterThanOrEqual(2);
    for (const id of sharingAccountIds) {
      expect(planOf.get(id)).toBe(hotPlanId);
      expect(overrides.has(`${id} ${hotCapabilityKey}`)).toBe(false);
    }
    expect(planOf.get(fixtures.overriddenAccountId)).toBe(hotPlanId);
    expect(overrides.has(`${fixtures.overriddenAccountId} ${hotCapabilityKey}`)).toBe(true);
    expect(planOf.get(control.accountId)).not.toBe(hotPlanId);
    expect(control.capabilityKey).not.toBe(hotCapabilityKey);

    const types = new Map(manifest.capabilities.map((c) => [c.key, c.type]));
    for (const [type, cases] of Object.entries(fixtures.byType)) {
      for (const [kind, { accountId, capabilityKey }] of Object.entries(cases)) {
        const name = `${accountId} ${capabilityKey}`;
        expect(types.get(capabilityKey)).toBe(type);
        expect(overrides.get(name)).toBe(kind === 'absent' ? undefined : kind);
        if (kind === 'absent') {
          expect(grants.has(`${planOf.get(accountId) ?? ''} ${capabilityKey}`)).toBe(false);
        }
      }
    }
    expect(Object.keys(fixtures.byType)).toHaveLength(3);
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
    // The demo shows zero only as an override: each of its plans gives a real limit.
    expect(manifest.planGrants.some(([, , value]) => value === 0)).toBe(profile === 'acceptance');
    expect(manifest.overrides.some((o) => o[2] === 'grant' && o[3] === 0)).toBe(true);
  });

  it('refuses to seed a database that already has data', () => {
    expect(() => insertSeed(db, manifest)).toThrow(InvalidSeedError);
  });
});

describe('the demo seed', () => {
  const { manifest } = generateSeed('demo');
  const levels: Record<string, readonly unknown[]> = {
    'support.tier': ['community', 'standard', 'priority'],
    'data.refresh': ['daily', 'hourly', 'realtime'],
  };
  const grantsOf = (planId: string) =>
    new Map(manifest.planGrants.filter(([p]) => p === planId).map(([, key, v]) => [key, v]));
  /** Whether `more` gives at least as much as `less`, for the demo’s own capabilities. */
  const covers = (key: string, more: unknown, less: unknown): boolean => {
    if (more === undefined) return false;
    const order = levels[key];
    if (order !== undefined) return order.indexOf(more) >= order.indexOf(less);
    return typeof less === 'number' ? Number(more) >= less : true;
  };

  it('describes every plan', () => {
    for (const { description } of manifest.plans) expect(description?.trim()).toBeTruthy();
  });

  it('steps up: each plan gives at least what the one below it gives', () => {
    for (const [lower, higher] of [
      ['free', 'pro'],
      ['pro', 'enterprise'],
    ] as const) {
      const above = grantsOf(higher);
      for (const [key, value] of grantsOf(lower)) {
        expect(covers(key, above.get(key), value), `${higher} ${key}`).toBe(true);
      }
      expect(above.size).toBeGreaterThan(grantsOf(lower).size);
    }
  });

  it('revokes only what the account’s plan gives', () => {
    const planOf = new Map(manifest.accounts.map(([id, , planId]) => [id, planId]));
    // Account 6 is left out: it exists to show every kind of case on one account.
    for (const [accountId, key, effect] of manifest.overrides) {
      if (effect !== 'revoke' || accountId === 'acct_000006') continue;
      const given = grantsOf(planOf.get(accountId) ?? '').has(key);
      expect(given, `${accountId} ${key}`).toBe(true);
    }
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
    // Unused capabilities, so no grant can be what gets the seed rejected.
    [
      'repeated enum options',
      {
        capabilities: [
          ...manifest.capabilities,
          { key: 'extra.tier', type: 'enum', enumOptions: ['a', 'a'], description: null },
        ],
      },
    ],
    [
      'no enum options',
      {
        capabilities: [
          ...manifest.capabilities,
          { key: 'extra.tier', type: 'enum', enumOptions: [], description: null },
        ],
      },
    ],
    [
      'a bad capability key',
      {
        capabilities: [
          ...manifest.capabilities,
          { key: 'Bad Key', type: 'enum', enumOptions: ['a'], description: null },
        ],
      },
    ],
    [
      'a repeated capability',
      {
        capabilities: [
          ...manifest.capabilities,
          { key: 'support.tier', type: 'enum', enumOptions: ['a'], description: null },
        ],
      },
    ],
    ['a negative seed', { identity: { ...manifest.identity, seed: -1 } }],
    ['a blank generator version', { identity: { ...manifest.identity, generatorVersion: ' ' } }],
    ['another format version', { formatVersion: 2 as unknown as 1 }],
    ['an extra root property', { ...({ note: 'x' } as object) }],
    [
      'a revoke with a value',
      { overrides: [['acct_000001', 'users.max', 'revoke', 1] as unknown as SeedOverride] },
    ],
  ])('rejects %s', (_, patch) => {
    expect(() => {
      validateSeed(change(patch));
    }).toThrow(InvalidSeedError);
  });

  it.each([
    ["INSERT INTO plans VALUES ('p', 'P', NULL)", 'plans'],
    ["INSERT INTO capabilities VALUES ('c', 'boolean', NULL, NULL)", 'capabilities'],
  ])('refuses to seed over existing rows in %s', (sql, table) => {
    const db = fresh(`not-empty-${table}.sqlite3`);
    db.exec(sql);
    expect(() => {
      insertSeed(db, manifest);
    }).toThrow(`${table} is not empty`);
    db.close();
  });

  function expectEmptyDomainTables(db: ReturnType<typeof fresh>): void {
    for (const table of [
      'plans',
      'capabilities',
      'accounts',
      'plan_grants',
      'account_overrides',
      'policy_history',
    ]) {
      expect(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get(), table).toBe(0);
    }
  }

  it('leaves all domain tables empty when validation fails', () => {
    const db = fresh('invalid-seed.sqlite3');
    try {
      const bad = change({ planGrants: [['pro', 'users.max', -1]] });
      expect(() => insertSeed(db, bad)).toThrow(InvalidSeedError);
      expectEmptyDomainTables(db);
    } finally {
      db.close();
    }
  });

  it('rolls back all domain tables when an override insert fails', () => {
    const db = fresh('partial.sqlite3');
    try {
      db.exec(
        "CREATE TRIGGER fail BEFORE INSERT ON account_overrides BEGIN SELECT RAISE(ABORT, 'stop'); END",
      );
      expect(() => insertSeed(db, manifest)).toThrow(/stop/);
      expectEmptyDomainTables(db);
    } finally {
      db.close();
    }
  });
});
