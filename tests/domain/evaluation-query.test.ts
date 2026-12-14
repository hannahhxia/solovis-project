// M1-T07: the production query and mapping, with the resolver, against the
// independent model; and what it does with unknown and corrupt data.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Database } from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InvalidPolicyError, resolve } from '../../apps/api/src/domain/resolver.js';
import { openDatabase } from '../../apps/api/src/persistence/connection.js';
import {
  EVALUATION_QUERY,
  InvalidStoredDataError,
  createEvaluationRepository,
} from '../../apps/api/src/persistence/evaluation.js';
import { applyMigrations } from '../../apps/api/src/persistence/migrate.js';
import { generateSeed } from '../../apps/api/src/persistence/seed/generate.js';
import { insertSeed } from '../../apps/api/src/persistence/seed/insert.js';
import { parseSeedManifest } from '../reference/manifest.ts';
import { ReferenceModel } from '../reference/model.ts';

const MAX = Number.MAX_SAFE_INTEGER;
const { manifest, fixtures } = generateSeed('demo');
const { hotPlanId, hotCapabilityKey, sharingAccountIds, overriddenAccountId } = fixtures;
const [sharer = ''] = sharingAccountIds;

let directory: string;
let file: string;
let db: Database;
// One repository per test, reused across changes, so a cache would be seen.
let repository: ReturnType<typeof createEvaluationRepository>;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'entitlements-query-'));
  file = path.join(directory, 'db.sqlite3');
  db = openDatabase(file, { create: true });
  applyMigrations(db);
  insertSeed(db, manifest);
  repository = createEvaluationRepository(db);
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

function evaluate(accountId: string, capability: string) {
  const found = repository.read(accountId, capability);
  if (found.status !== 'found') return found.status;
  return {
    accountId,
    capability,
    policyRevision: found.policyRevision,
    ...resolve(found.input),
  };
}

const everything = () =>
  new Map(
    manifest.accounts.flatMap(([accountId]) =>
      manifest.capabilities.map(({ key }) => [`${accountId} ${key}`, evaluate(accountId, key)]),
    ),
  );

const setHotGrant = (text: string) =>
  db
    .prepare('UPDATE plan_grants SET value = ? WHERE plan_id = ? AND capability_key = ?')
    .run(text, hotPlanId, hotCapabilityKey);

const history = (connection: Database, id: number) =>
  connection
    .prepare(
      `INSERT INTO policy_history (id, at, subject_kind, subject_id, capability_key, operation, "after")
       VALUES (?, '2026-12-13T00:00:00.000Z', 'plan', ?, ?, 'create', '{"value":1}')`,
    )
    .run(id, hotPlanId, hotCapabilityKey);

describe('evaluation query', () => {
  it('gives the reference model decision for every account and capability', () => {
    const model = new ReferenceModel(parseSeedManifest(structuredClone(manifest)), []);
    for (const [accountId] of manifest.accounts) {
      for (const { key } of manifest.capabilities) {
        expect(model.evaluate(accountId, key)).toStrictEqual({
          ok: true,
          body: evaluate(accountId, key),
        });
      }
    }
  });

  it('reports unknown entities, the capability first', () => {
    expect(evaluate('acct_999999', hotCapabilityKey)).toBe('unknown_account');
    expect(evaluate(sharer, 'nope')).toBe('unknown_capability');
    expect(evaluate('acct_999999', 'nope')).toBe('unknown_capability');
    expect(evaluate("' OR 1=1 --", hotCapabilityKey)).toBe('unknown_account');
  });

  it('isolates a change to one account, or to the accounts on one plan', () => {
    const before = everything();
    db.prepare('DELETE FROM account_overrides WHERE account_id = ? AND capability_key = ?').run(
      overriddenAccountId,
      hotCapabilityKey,
    );
    const afterOverride = everything();
    const changed = (a: typeof before, b: typeof before) =>
      [...a.keys()].filter((key) => JSON.stringify(a.get(key)) !== JSON.stringify(b.get(key)));
    expect(changed(before, afterOverride)).toStrictEqual([
      `${overriddenAccountId} ${hotCapabilityKey}`,
    ]);

    setHotGrant('26');
    const onPlan = new Set(
      manifest.accounts.filter(([, , planId]) => planId === hotPlanId).map(([id]) => id),
    );
    const moved = changed(afterOverride, everything());
    expect(moved.length).toBeGreaterThan(sharingAccountIds.length);
    for (const name of moved) {
      const [accountId = '', capability] = name.split(' ');
      expect(onPlan).toContain(accountId);
      expect(capability).toBe(hotCapabilityKey);
    }
  });

  it('sees a commit from another connection, whole, with its revision', () => {
    const writer = openDatabase(file);
    try {
      writer.exec('BEGIN IMMEDIATE');
      history(writer, 7);
      writer
        .prepare('UPDATE plan_grants SET value = ? WHERE plan_id = ? AND capability_key = ?')
        .run('26', hotPlanId, hotCapabilityKey);
      expect(evaluate(sharer, hotCapabilityKey)).toMatchObject({ value: 25, policyRevision: 0 });
      writer.exec('COMMIT');
      expect(evaluate(sharer, hotCapabilityKey)).toMatchObject({ value: 26, policyRevision: 7 });
    } finally {
      writer.close();
    }
  });

  it('executes one statement even if a writer commits as the query returns', () => {
    const prepared: string[] = [];
    let executions = 0;
    const writer = openDatabase(file);
    const watched = {
      prepare: (sql: string) => {
        prepared.push(sql);
        const statement = db.prepare<[{ account: string; capability: string }]>(sql);
        return {
          get: (parameters: { account: string; capability: string }) => {
            const row = statement.get(parameters);
            executions += 1;
            if (executions === 1) writer.exec('COMMIT');
            return row;
          },
        };
      },
    } as unknown as Database;
    try {
      writer.exec('BEGIN IMMEDIATE');
      history(writer, 7);
      writer
        .prepare('UPDATE plan_grants SET value = ? WHERE plan_id = ? AND capability_key = ?')
        .run('26', hotPlanId, hotCapabilityKey);

      const reader = createEvaluationRepository(watched);
      expect(reader.read(sharer, hotCapabilityKey)).toMatchObject({
        status: 'found',
        policyRevision: 0,
        input: { planGrant: { value: 25 } },
      });
      expect(executions).toBe(1);
      expect(reader.read(sharer, hotCapabilityKey)).toMatchObject({
        status: 'found',
        policyRevision: 7,
        input: { planGrant: { value: 26 } },
      });
      expect(executions).toBe(2);
      expect(prepared).toStrictEqual([EVALUATION_QUERY]);
    } finally {
      writer.close();
    }
  });

  it('writes nothing', () => {
    const changes = () => db.prepare('SELECT total_changes()').pluck().get();
    const version = () => db.pragma('data_version', { simple: true });
    const other = openDatabase(file);
    const seen = other.pragma('data_version', { simple: true });
    const before = [changes(), version()];
    everything();
    expect([changes(), version()]).toStrictEqual(before);
    expect(other.pragma('data_version', { simple: true })).toBe(seen);
    other.close();
  });

  it.each([0, 1, MAX])('returns the integer %d exactly', (value) => {
    setHotGrant(String(value));
    expect(evaluate(sharer, hotCapabilityKey)).toMatchObject({ allowed: true, value });
    expect(JSON.stringify(evaluate(sharer, hotCapabilityKey))).toContain(
      `"value":${String(value)},`,
    );
  });

  it('returns the largest revision exactly', () => {
    history(db, MAX);
    expect(evaluate(sharer, hotCapabilityKey)).toMatchObject({ policyRevision: MAX });
  });

  it('searches by key, never scans', () => {
    const plan = db
      .prepare<[object], { detail: string }>(`EXPLAIN QUERY PLAN ${EVALUATION_QUERY}`)
      .all({ account: sharer, capability: hotCapabilityKey })
      .map((row) => row.detail);
    expect(plan.filter((line) => line.startsWith('SCAN'))).toStrictEqual([]);
    for (const table of ['c', 'a', 'p', 'g', 'o']) {
      expect(plan.join('\n')).toMatch(
        new RegExp(`SEARCH ${table} USING (PRIMARY KEY|(COVERING )?INDEX)`),
      );
    }
    expect(plan.join('\n')).toMatch(/SEARCH policy_history$/m);
  });
});

describe('corrupt stored data', () => {
  // The constraints are switched off to plant what they would refuse.
  const corrupt = (sql: string, ...values: unknown[]) => {
    db.pragma('ignore_check_constraints = ON');
    db.pragma('foreign_keys = OFF');
    expect(db.prepare(sql).run(...values).changes).toBeGreaterThan(0);
  };
  const fails = (accountId: string, capability: string) =>
    expect(() => evaluate(accountId, capability)).toThrow(InvalidStoredDataError);

  it.each([
    'nonsense',
    '-1',
    '1.5',
    '1e3',
    ' 1',
    '9007199254740992',
    'false',
    'null',
    'true',
    '"x"',
    '{}',
  ])('rejects the plan grant %j for an integer, even when an override beats it', (text) => {
    corrupt(
      'UPDATE plan_grants SET value = ? WHERE plan_id = ? AND capability_key = ?',
      text,
      hotPlanId,
      hotCapabilityKey,
    );
    fails(sharer, hotCapabilityKey);
    fails(overriddenAccountId, hotCapabilityKey);
  });

  it.each([
    ['a revoke with a value', "effect = 'revoke', value = '1'"],
    ['a grant without one', "effect = 'grant', value = NULL"],
    ['an unknown effect', "effect = 'deny', value = NULL"],
    ['an ill-typed grant', "effect = 'grant', value = 'true'"],
  ])('rejects %s', (_, assignment) => {
    corrupt(
      `UPDATE account_overrides SET ${assignment} WHERE account_id = ? AND capability_key = ?`,
      overriddenAccountId,
      hotCapabilityKey,
    );
    fails(overriddenAccountId, hotCapabilityKey);
  });

  const enumKey = fixtures.byType.enum.grant.capabilityKey;
  it.each([
    ['an unknown type', "type = 'float'"],
    ['options on an integer', `enum_options = '["a"]'`],
  ])('rejects a capability with %s', (_, assignment) => {
    corrupt(`UPDATE capabilities SET ${assignment} WHERE key = ?`, hotCapabilityKey);
    fails(sharer, hotCapabilityKey);
    fails('acct_999999', hotCapabilityKey);
  });

  it.each(['nonsense', '[]', '{}', '[1]', '["a","a"]', '[""]', null])(
    'rejects enum options %j',
    (options) => {
      corrupt('UPDATE capabilities SET enum_options = ? WHERE key = ?', options, enumKey);
      fails(sharer, enumKey);
    },
  );

  it('rejects malformed UTF-8 instead of granting its replacement character', () => {
    const { accountId, capabilityKey } = fixtures.byType.enum.grant;
    const enumOptions = manifest.capabilities.find((c) => c.key === capabilityKey)?.enumOptions;
    if (!enumOptions) throw new Error('missing enum options for fixture');
    db.prepare('UPDATE capabilities SET enum_options = ? WHERE key = ?').run(
      JSON.stringify([...enumOptions, '\uFFFD']),
      capabilityKey,
    );
    const sql =
      'UPDATE account_overrides SET value = CAST(? AS TEXT) WHERE account_id = ? AND capability_key = ?';
    const write = db.prepare(sql);
    expect(write.run(Buffer.from('22efbfbd22', 'hex'), accountId, capabilityKey).changes).toBe(1);
    expect(repository.read(accountId, capabilityKey)).toMatchObject({
      status: 'found',
      input: { override: { effect: 'grant', value: '\uFFFD' } },
    });
    expect(write.run(Buffer.from('22ff22', 'hex'), accountId, capabilityKey).changes).toBe(1);
    fails(accountId, capabilityKey);
  });

  it('rejects an account whose plan ID is malformed', () => {
    corrupt("UPDATE accounts SET plan_id = 'Bad Plan' WHERE id = ?", sharer);
    fails(sharer, hotCapabilityKey);
  });

  it('rejects an account whose plan does not exist, rather than denying', () => {
    corrupt("UPDATE accounts SET plan_id = 'ghost' WHERE id = ?", sharer);
    fails(sharer, hotCapabilityKey);
    fails(sharer, fixtures.byType.boolean.absent.capabilityKey);
  });

  it('never reports corrupt data as a denial or a resolver success', () => {
    corrupt("UPDATE capabilities SET type = 'boolean' WHERE key = ?", hotCapabilityKey);
    expect(() => evaluate(sharer, hotCapabilityKey)).toThrow(
      expect.toSatisfy(
        (error) => error instanceof InvalidStoredDataError || error instanceof InvalidPolicyError,
      ) as Error,
    );
  });
});
