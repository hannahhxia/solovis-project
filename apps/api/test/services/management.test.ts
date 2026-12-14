/** The edit service: tokens, no-ops, refusals and atomicity of policy with history (R6, D5, D16). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  demoDatabase,
  brokenInvariants,
  policyState,
} from '../../../../tests/support/policy-db.js';
import { openDatabase } from '../../src/persistence/connection.js';
import { createEvaluationRepository } from '../../src/persistence/evaluation.js';
import { writeTransaction } from '../../src/persistence/transaction.js';
import {
  createManagementService,
  type Edit,
  type ManagementHooks,
} from '../../src/services/management.js';

const MAX = Number.MAX_SAFE_INTEGER;
const ACTORS = ['demo-admin-1', 'demo-admin-2'];
const AT = '2026-12-13T12:00:00.000Z';

let demo: ReturnType<typeof demoDatabase>;
beforeEach(() => {
  demo = demoDatabase();
  demo.db.exec(
    "DELETE FROM plan_grants WHERE plan_id = 'pro' AND capability_key = 'exports.monthly'",
  );
});
afterEach(() => {
  demo.close();
});

const service = (hooks?: ManagementHooks) =>
  createManagementService({
    db: demo.db,
    actors: ACTORS,
    clock: () => new Date(AT),
    ...(hooks === undefined ? {} : { hooks }),
  });

// Seeded: pro grants users/exports limits; account 4 overrides the hot one.
const hot = () => demo.fixtures.hotCapabilityKey;
/** An integer capability the pro plan does not grant (see beforeEach). */
const absent = () => 'exports.monthly';
const common = { actor: null, reason: null } as const;

const planEdit = (
  value: number | string | null,
  expectedRevision: number | null,
  key = hot(),
): Edit => ({
  ...common,
  subjectKind: 'plan',
  subjectId: 'pro',
  capabilityKey: key,
  after: value === null ? null : { value },
  expectedRevision,
});

const overrideEdit = (
  after: Extract<Edit, { subjectKind: 'account' }>['after'],
  expectedRevision: number | null,
  key = hot(),
): Edit => ({
  ...common,
  subjectKind: 'account',
  subjectId: 'acct_000003',
  capabilityKey: key,
  after,
  expectedRevision,
});

const history = () =>
  demo.db.prepare<[], Record<string, unknown>>('SELECT * FROM policy_history ORDER BY id').all();

describe('plan grant edits', () => {
  it('updates a seeded entry with token 0 and records one change', () => {
    const outcome = service().edit({
      ...planEdit(26, 0),
      actor: 'demo-admin-1',
      reason: '  quarterly change  ',
    });
    expect(outcome).toStrictEqual({
      status: 'committed',
      created: false,
      entry: { capabilityKey: hot(), value: 26, revision: 1 },
      policyRevision: 1,
    });
    expect(history()).toStrictEqual([
      {
        id: 1,
        at: AT,
        actor: 'demo-admin-1',
        subject_kind: 'plan',
        subject_id: 'pro',
        capability_key: hot(),
        operation: 'update',
        before: '{"value":25}',
        after: '{"value":26}',
        reason: 'quarterly change',
      },
    ]);
    expect(brokenInvariants(demo.db)).toStrictEqual([]);
  });

  it('creates, removes and creates again, each with a new ID', () => {
    const edits = service();
    expect(edits.edit(planEdit(0, null, absent()))).toMatchObject({
      created: true,
      entry: { value: 0, revision: 1 },
    });
    expect(edits.edit(planEdit(null, 1, absent()))).toStrictEqual({
      status: 'committed',
      created: false,
      entry: null,
      policyRevision: 2,
    });
    // A repeated removal conflicts; so does the old token after recreation.
    expect(edits.edit(planEdit(null, 1, absent()))).toStrictEqual({
      status: 'rejected',
      code: 'revision_conflict',
      currentEntry: null,
    });
    expect(edits.edit(planEdit(MAX, null, absent()))).toMatchObject({ policyRevision: 3 });
    expect(edits.edit(planEdit(5, 1, absent()))).toStrictEqual({
      status: 'rejected',
      code: 'revision_conflict',
      currentEntry: { capabilityKey: absent(), value: MAX, revision: 3 },
    });
    expect(history().map((row) => row['operation'])).toStrictEqual(['create', 'delete', 'create']);
    expect(brokenInvariants(demo.db)).toStrictEqual([]);
  });

  it('refuses a create over an existing entry', () => {
    expect(service().edit(planEdit(1, null))).toStrictEqual({
      status: 'rejected',
      code: 'already_exists',
      currentEntry: { capabilityKey: hot(), value: 25, revision: 0 },
    });
  });

  it('treats an equal value as a no-op, but only with the right token', () => {
    const edits = service();
    edits.edit(planEdit(3, null, absent()));
    const before = policyState(demo.db);
    expect(edits.edit({ ...planEdit(25, 0), reason: 'only a reason' })).toStrictEqual({
      status: 'no_op',
      entry: { capabilityKey: hot(), value: 25, revision: 0 },
      policyRevision: 1,
    });
    expect(edits.edit(planEdit(25, 9))).toMatchObject({ code: 'revision_conflict' });
    expect(policyState(demo.db)).toStrictEqual(before);
  });
});

describe('override edits', () => {
  it('adds a redundant grant, then a revoke, then removes it', () => {
    const edits = service();
    // Equal to the plan's value, yet a real change: it pins the account.
    expect(edits.edit(overrideEdit({ effect: 'grant', value: 25 }, null))).toMatchObject({
      created: true,
      entry: { capabilityKey: hot(), effect: 'grant', value: 25, revision: 1 },
    });
    expect(edits.edit(overrideEdit({ effect: 'revoke' }, 1))).toMatchObject({
      created: false,
      entry: { effect: 'revoke', revision: 2 },
    });
    expect(edits.edit(overrideEdit({ effect: 'revoke' }, 2))).toMatchObject({ status: 'no_op' });
    expect(edits.edit(overrideEdit(null, 2))).toMatchObject({ entry: null, policyRevision: 3 });
    expect(history().map((row) => [row['before'], row['after']])).toStrictEqual([
      [null, '{"effect":"grant","value":25}'],
      ['{"effect":"grant","value":25}', '{"effect":"revoke"}'],
      ['{"effect":"revoke"}', null],
    ]);
    expect(brokenInvariants(demo.db)).toStrictEqual([]);
  });
});

describe('refusals', () => {
  const unchanged = (edit: Edit, expected: object) => {
    const before = policyState(demo.db);
    expect(service().edit(edit)).toMatchObject({ status: 'rejected', ...expected });
    expect(policyState(demo.db)).toStrictEqual(before);
    expect(demo.db.inTransaction).toBe(false);
  };

  it('names the unknown subject before the unknown capability', () => {
    unchanged({ ...planEdit(1, 0, 'nope'), subjectId: 'nope' }, { code: 'plan_not_found' });
    unchanged(
      { ...overrideEdit({ effect: 'revoke' }, 0, 'nope'), subjectId: 'acct_999999' },
      { code: 'account_not_found' },
    );
    unchanged(planEdit(1, 0, 'nope'), { code: 'capability_not_found' });
  });

  it('checks the token before the value', () => {
    unchanged(planEdit(-1, 7), { code: 'revision_conflict' });
    unchanged(planEdit(-1, 0), { code: 'validation_failed' });
  });

  it.each<[string, () => Edit, string]>([
    ['an unknown actor', () => ({ ...planEdit(1, 0), actor: 'someone' }), '/headers/x-acting-as'],
    ['a blank reason', () => ({ ...planEdit(1, 0), reason: ' ' }), '/body/reason'],
    ['a long reason', () => ({ ...planEdit(1, 0), reason: 'x'.repeat(501) }), '/body/reason'],
    ['a fractional token', () => planEdit(1, 0.5), '/body/expectedRevision'],
    ['a negative token', () => planEdit(1, -1), '/body/expectedRevision'],
    ['a removal without a token', () => planEdit(null, null), '/body/expectedRevision'],
    [
      'a value of the wrong type',
      () => overrideEdit({ effect: 'grant', value: true }, null),
      '/body/value',
    ],
    [
      'an enum value outside the options',
      () => overrideEdit({ effect: 'grant', value: 'platinum' }, null, 'support.tier'),
      '/body/value',
    ],
    [
      'an enum value in the wrong case',
      () => planEdit('Realtime', 0, 'data.refresh'),
      '/body/value',
    ],
  ])('rejects %s', (_, edit, path) => {
    unchanged(edit(), { code: 'validation_failed', issues: [{ path }] });
  });

  it('accepts a 500 code point reason after trimming', () => {
    const reason = ` ${'😀'.repeat(500)} `;
    expect(service().edit({ ...planEdit(1, 0), reason })).toMatchObject({ status: 'committed' });
    expect(history()[0]?.['reason']).toBe('😀'.repeat(500));
  });

  it('refuses rather than wrapping when history IDs are exhausted', () => {
    demo.db
      .prepare(
        `INSERT INTO policy_history (id, at, subject_kind, subject_id, capability_key, operation, "after")
         VALUES (?, ?, 'plan', 'pro', ?, 'create', '{"value":1}')`,
      )
      .run(MAX, AT, absent());
    unchanged(planEdit(26, 0), { code: 'internal_error' });
  });

  it('reports a locked database as unavailable, with nothing written', () => {
    const other = openDatabase(demo.file);
    other.exec('BEGIN IMMEDIATE');
    unchanged(planEdit(26, 0), { code: 'storage_unavailable' });
    other.exec('ROLLBACK');
    other.close();
  });

  it('does not overwrite corrupt current data', () => {
    demo.db.exec(`UPDATE plan_grants SET value = '"x"' WHERE capability_key = '${hot()}'`);
    unchanged(planEdit(26, 0), { code: 'internal_error' });
  });
});

describe('failure at each point of the transaction', () => {
  const inserted = (id: number) =>
    demo.db.prepare('SELECT count(*) FROM policy_history WHERE id = ?').pluck().get(id);
  const hotValue = () =>
    demo.db
      .prepare("SELECT value FROM plan_grants WHERE plan_id = 'pro' AND capability_key = ?")
      .pluck()
      .get(hot());
  const boom = () => {
    throw new Error('boom');
  };

  it.each(['afterHistory', 'afterPolicy', 'beforeCommit'] as const)(
    'rolls back history and policy when %s fails',
    (point) => {
      let seen: unknown[] = [];
      const fault = () => {
        seen = [inserted(1), hotValue()];
        boom();
      };
      const separate = openDatabase(demo.file);
      const before = policyState(separate);
      const outcome = service({ [point]: fault }).edit(planEdit(26, 0));

      expect(outcome).toMatchObject({ status: 'rejected', code: 'internal_error' });
      // The hook ran after the write it targets.
      expect(seen).toStrictEqual([1, point === 'afterHistory' ? '25' : '26']);
      expect(policyState(separate)).toStrictEqual(before);
      separate.close();
      expect(service().edit(planEdit(26, 0))).toMatchObject({ status: 'committed' });
    },
  );

  it('reports unknown, not rollback, when the acknowledgement is lost after commit', () => {
    const outcome = service({ afterCommit: boom }).edit(planEdit(26, 0));
    expect(outcome).toMatchObject({ status: 'unknown', code: 'internal_error' });
    const separate = openDatabase(demo.file);
    expect(separate.prepare('SELECT count(*) FROM policy_history').pluck().get()).toBe(1);
    separate.close();
    expect(brokenInvariants(demo.db)).toStrictEqual([]);
    expect(demo.db.open).toBe(true);
  });

  it('confirms rollback when COMMIT fails and the transaction stays open', () => {
    const deferredViolation = () => {
      demo.db.pragma('defer_foreign_keys = ON');
      demo.db.exec("INSERT INTO accounts VALUES ('acct_999999', 'x', 'nope')");
    };
    const before = policyState(demo.db);
    const outcome = service({ beforeCommit: deferredViolation }).edit(planEdit(26, 0));
    expect(outcome).toMatchObject({ status: 'rejected', code: 'internal_error' });
    expect(policyState(demo.db)).toStrictEqual(before);
    expect(demo.db.inTransaction).toBe(false);
  });

  it('retires the connection when COMMIT fails with no transaction left', () => {
    const reader = createEvaluationRepository(demo.db);
    const edits = service({ beforeCommit: () => demo.db.exec('ROLLBACK') });
    expect(edits.edit(planEdit(26, 0))).toMatchObject({ status: 'unknown' });
    expect(demo.db.open).toBe(false);
    expect(() => reader.read(demo.fixtures.sharingAccountIds[0] ?? '', hot())).toThrow(
      'The database connection is not open',
    );
    expect(edits.edit(planEdit(26, 0))).toMatchObject({
      status: 'rejected',
      code: 'storage_unavailable',
    });
  });

  it('preserves unknown and fences a handle even when close fails', () => {
    const real = demo.db;
    const stuck = new Proxy(real, {
      get(target, property) {
        if (property === 'close')
          return () => {
            throw new Error('close failed');
          };
        const member: unknown = Reflect.get(target, property);
        return typeof member === 'function' ? (member.bind(target) as unknown) : member;
      },
    });
    const edits = createManagementService({
      db: stuck,
      actors: ACTORS,
      hooks: { beforeCommit: () => real.exec('ROLLBACK') },
    });
    const reader = createEvaluationRepository(stuck);
    expect(edits.edit(planEdit(26, 0))).toMatchObject({ status: 'unknown' });
    expect(real.open).toBe(true);
    expect(() => reader.read(demo.fixtures.sharingAccountIds[0] ?? '', hot())).toThrow(
      'The database connection is not open',
    );
    expect(edits.edit(planEdit(26, 0))).toMatchObject({
      status: 'rejected',
      code: 'storage_unavailable',
    });
  });

  it('closes the connection when rollback cannot be done', () => {
    const real = openDatabase(demo.file);
    const stuck = new Proxy(real, {
      get(target, property) {
        if (property === 'exec') {
          return (sql: string) => {
            if (sql === 'ROLLBACK') throw new Error('cannot roll back');
            return target.exec(sql);
          };
        }
        const member: unknown = Reflect.get(target, property);
        return typeof member === 'function' ? (member.bind(target) as unknown) : member;
      },
    });
    const result = writeTransaction(stuck, () => {
      real.exec("UPDATE plans SET name = 'changed' WHERE id = 'pro'");
      return boom();
    });
    expect(result).toMatchObject({ status: 'unknown' });
    expect(real.open).toBe(false);
    expect(demo.db.prepare("SELECT name FROM plans WHERE id = 'pro'").pluck().get()).toBe('Pro');
  });
});

describe('guards on the write itself', () => {
  const moveToken = (table: 'plan_grants' | 'account_overrides') => () => {
    demo.db.exec(`UPDATE ${table} SET revision = 99 WHERE capability_key = '${hot()}'`);
  };
  const overrideOf = (after: Extract<Edit, { subjectKind: 'account' }>['after']): Edit => ({
    ...overrideEdit(after, 0),
    subjectId: demo.fixtures.overriddenAccountId,
  });

  it.each<[string, () => Edit, 'plan_grants' | 'account_overrides']>([
    ['plan update', () => planEdit(26, 0), 'plan_grants'],
    ['plan removal', () => planEdit(null, 0), 'plan_grants'],
    ['override update', () => overrideOf({ effect: 'revoke' }), 'account_overrides'],
    ['override removal', () => overrideOf(null), 'account_overrides'],
  ])('rolls back a %s that no longer matches its token', (_, edit, table) => {
    const before = policyState(demo.db);
    const outcome = service({ afterHistory: moveToken(table) }).edit(edit());
    expect(outcome).toMatchObject({ status: 'rejected', code: 'internal_error' });
    expect(policyState(demo.db)).toStrictEqual(before);
  });

  it('takes the write lock before reading, so even a stale edit finds it held', () => {
    const other = openDatabase(demo.file);
    other.exec('BEGIN IMMEDIATE');
    expect(service().edit(planEdit(26, 7))).toMatchObject({ code: 'storage_unavailable' });
    other.exec('ROLLBACK');
    other.close();
  });

  it.each<[string, unknown, 'plan' | 'account']>([
    ['an unknown effect', { effect: 'deny' }, 'account'],
    ['a revoke with a value', { effect: 'revoke', value: 1 }, 'account'],
    ['a grant without one', { effect: 'grant' }, 'account'],
    ['an effect on a plan grant', { effect: 'grant', value: 3 }, 'plan'],
    ['an extra property', { value: 3, note: 'x' }, 'plan'],
    ['not an object', 3, 'plan'],
  ])('refuses %s instead of reading it as something else', (_, after, subjectKind) => {
    const base = subjectKind === 'plan' ? planEdit(1, null, absent()) : overrideEdit(null, null);
    const before = policyState(demo.db);
    expect(service().edit({ ...base, after } as unknown as Edit)).toMatchObject({
      code: 'validation_failed',
    });
    expect(policyState(demo.db)).toStrictEqual(before);
  });
});

describe('a full disk', () => {
  it('is reported as not committed once SQLite has already ended the transaction', () => {
    const pages = demo.db.pragma('page_count', { simple: true }) as number;
    demo.db.pragma(`max_page_count = ${String(pages)}`);
    // Each change appends history, so one of them soon needs a new page.
    let token = 0;
    for (let k = 0; k < 500; k += 1) {
      const before = history();
      const outcome = service().edit({ ...planEdit(100 + k, token), reason: 'x'.repeat(500) });
      if (outcome.status === 'committed') {
        token = outcome.policyRevision;
        continue;
      }
      expect(outcome).toMatchObject({ status: 'rejected', code: 'storage_unavailable' });
      expect((outcome as { error: { code: string } }).error.code).toBe('SQLITE_FULL');
      expect(history()).toEqual(before);
      expect(demo.db.inTransaction).toBe(false);
      return;
    }
    throw new Error('the database never filled');
  });
});
