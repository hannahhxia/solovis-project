// M3-T02: the history read. Expected rows are read with plain SQL written here.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HISTORY_QUERY, SUBJECT_HISTORY_QUERY } from '../../src/persistence/history.js';
import { readHarness } from './read-support.js';

let h: ReturnType<typeof readHarness>;

beforeEach(() => {
  h = readHarness();
});
afterEach(async () => {
  await h.shutdown();
});

interface Page {
  items: { id: number; subjectId: string }[];
  nextBefore: number | null;
}

async function page(query = '') {
  const reply = await h.get(`/v1/history${query}`);
  expect(reply.status).toBe(200);
  return reply.body as Page;
}

const ids = async (query = '') => (await page(query)).items.map((item) => item.id);

/** A history row written directly, so IDs can be chosen. */
function insert(
  id: number | bigint,
  subjectKind = 'plan',
  subjectId = 'pro',
  actor: string | null = null,
) {
  h.db
    .prepare(
      `INSERT INTO policy_history
         (id, at, actor, subject_kind, subject_id, capability_key, operation, "before", "after", reason)
       VALUES (?, '2026-12-14T00:00:00.000Z', ?, ?, ?, 'exports.monthly', 'create', NULL, ?, NULL)`,
    )
    .run(
      id,
      actor,
      subjectKind,
      subjectId,
      subjectKind === 'plan' ? '{"value":1}' : '{"effect":"revoke"}',
    );
}

async function edit(url: string, method: 'PUT' | 'POST', body: object, actor?: string) {
  const response = await h.app.inject({
    method,
    url,
    headers: {
      'content-type': 'application/json',
      ...(actor === undefined ? {} : { 'x-acting-as': actor }),
    },
    payload: JSON.stringify(body),
  });
  expect(response.statusCode).toBeLessThan(300);
}

describe('history', () => {
  it.each(['', '?subjectKind=plan&subjectId=pro'])(
    'refuses an unsafe newest history ID %s',
    async (query) => {
      insert(1);
      h.db.pragma('ignore_check_constraints = ON');
      insert(9_007_199_254_740_992n);
      expect(await h.get(`/v1/history${query}`)).toMatchObject({
        status: 500,
        body: { error: { code: 'internal_error' } },
      });
    },
  );

  it('refuses a stored actor outside the configured list', async () => {
    insert(1, 'plan', 'pro', 'unknown-operator');
    const reply = await h.get('/v1/history');
    expect(reply).toMatchObject({ status: 500, body: { error: { code: 'internal_error' } } });
    expect(reply.text).not.toContain('unknown-operator');
  });

  it('is empty before any edit', async () => {
    expect((await h.get('/v1/history')).text).toBe('{"items":[],"nextBefore":null}');
  });

  it('returns every change newest first, deleted entries included, in the exact shape', async () => {
    const at = '2026-12-14T01:02:03.456Z';
    const plan = '/v1/plans/pro/grants/exports.monthly';
    const override = '/v1/accounts/acct_000003/overrides/exports.monthly';
    h.db.exec(
      "DELETE FROM account_overrides WHERE account_id = 'acct_000003' AND capability_key = 'exports.monthly'",
    );
    h.db.exec(
      "DELETE FROM plan_grants WHERE plan_id = 'pro' AND capability_key = 'exports.monthly'",
    );
    await edit(plan, 'PUT', { value: 0, expectedRevision: null }, 'demo-admin-1');
    await edit(plan, 'PUT', { value: 7, expectedRevision: 1, reason: ' more ' });
    await edit(override, 'PUT', { effect: 'revoke', expectedRevision: null }, 'demo-admin-2');
    await edit(override, 'PUT', { effect: 'grant', value: 9, expectedRevision: 3 });
    await edit(`${override}/remove`, 'POST', { expectedRevision: 4, reason: 'done' });
    await edit(`${plan}/remove`, 'POST', { expectedRevision: 2 });

    const planEntry = { subjectKind: 'plan', subjectId: 'pro', capabilityKey: 'exports.monthly' };
    const account = {
      subjectKind: 'account',
      subjectId: 'acct_000003',
      capabilityKey: 'exports.monthly',
    };
    const entry = (
      id: number,
      actor: string | null,
      subject: object,
      operation: string,
      before: object | null,
      after: object | null,
      reason: string | null,
    ) => ({ id, at, actor, ...subject, operation, before, after, reason });
    const items = [
      entry(6, null, planEntry, 'delete', { value: 7 }, null, null),
      entry(5, null, account, 'delete', { effect: 'grant', value: 9 }, null, 'done'),
      entry(4, null, account, 'update', { effect: 'revoke' }, { effect: 'grant', value: 9 }, null),
      entry(3, 'demo-admin-2', account, 'create', null, { effect: 'revoke' }, null),
      entry(2, null, planEntry, 'update', { value: 0 }, { value: 7 }, 'more'),
      entry(1, 'demo-admin-1', planEntry, 'create', null, { value: 0 }, null),
    ];
    // Strict: exactly these fields, none missing or extra.
    expect((await h.get('/v1/history')).body).toStrictEqual({ items, nextBefore: null });
    expect((await h.get('/v1/history?subjectKind=plan&subjectId=pro')).body).toEqual({
      items: items.filter((item) => [6, 2, 1].includes(item.id)),
      nextBefore: null,
    });
    expect(await ids('?subjectKind=account&subjectId=acct_000003')).toEqual([5, 4, 3]);
    expect(await ids('?subjectKind=account&subjectId=acct_000001')).toEqual([]);
  });

  it('pages across gaps, and newer changes never shift older pages', async () => {
    for (const id of [2, 5, 9, 40, 41, 700]) insert(id);
    const first = await page('?limit=2');
    expect([first.items.map((i) => i.id), first.nextBefore]).toEqual([[700, 41], 41]);
    insert(900);
    const second = await page('?limit=2&before=41');
    expect([second.items.map((i) => i.id), second.nextBefore]).toEqual([[40, 9], 9]);
    const third = await page('?limit=2&before=9');
    // Exactly a full page with nothing older says there is no more.
    expect([third.items.map((i) => i.id), third.nextBefore]).toEqual([[5, 2], null]);
    expect(await ids('?before=2')).toEqual([]);
    expect(await ids('?before=1')).toEqual([]);
    expect(await ids(`?before=${String(Number.MAX_SAFE_INTEGER)}&limit=1`)).toEqual([900]);
  });

  it('keeps a subject filter across pages', async () => {
    for (let id = 1; id <= 8; id += 1) {
      insert(id, id % 2 === 0 ? 'account' : 'plan', id % 2 === 0 ? 'acct_000001' : 'pro');
    }
    const query = '?subjectKind=account&subjectId=acct_000001&limit=3';
    const first = await page(query);
    expect([first.items.map((i) => i.id), first.nextBefore]).toEqual([[8, 6, 4], 4]);
    expect(await ids(`${query}&before=4`)).toEqual([2]);
  });

  it('defaults to 20 and allows 100', async () => {
    for (let id = 1; id <= 101; id += 1) insert(id);
    expect((await ids()).length).toBe(20);
    expect((await page('?limit=100')).nextBefore).toBe(2);
  });

  it.each([
    ['subjectKind=plan', 400, 'validation_failed'],
    ['subjectId=pro', 400, 'validation_failed'],
    ['subjectKind=user&subjectId=pro', 400, 'validation_failed'],
    ['subjectKind=plan&subjectId=Pro', 400, 'validation_failed'],
    ['subjectKind=plan&subjectId=nope', 404, 'plan_not_found'],
    ['subjectKind=account&subjectId=pro', 404, 'account_not_found'],
    ['before=0', 400, 'validation_failed'],
    ['before=-1', 400, 'validation_failed'],
    ['before=01', 400, 'validation_failed'],
    ['before=9007199254740992', 400, 'validation_failed'],
    ['before=', 400, 'validation_failed'],
    ['limit=0', 400, 'validation_failed'],
    ['limit=101', 400, 'validation_failed'],
    ['limit=2&limit=2', 400, 'validation_failed'],
    ['offset=1', 400, 'validation_failed'],
    ['__proto__=1', 400, 'validation_failed'],
    ['before=%ff', 400, 'validation_failed'],
  ])('refuses %s', async (query, status, code) => {
    const reply = await h.get(`/v1/history?${query}`);
    expect([reply.status, (reply.body as { error: { code: string } }).error.code]).toEqual([
      status,
      code,
    ]);
  });

  it.each(['PUT', 'POST', 'DELETE', 'PATCH'] as const)(
    'cannot be changed by %s',
    async (method) => {
      insert(1);
      const rows = () => h.db.prepare('SELECT * FROM policy_history').all();
      const before = rows();
      for (const url of ['/v1/history', '/v1/history/1']) {
        expect((await h.app.inject({ method, url })).statusCode).toBe(404);
      }
      expect(rows()).toEqual(before);
    },
  );

  it.each([
    ['a value that does not fit its capability', '{"value":true}'],
    ['an extra property', '{"value":1,"x":2}'],
    ['a number that would be rounded', '{"value":9007199254740993}'],
  ])('fails closed on %s', async (_name, after) => {
    h.db
      .prepare(
        `INSERT INTO policy_history (at, subject_kind, subject_id, capability_key, operation, "after")
         VALUES ('2026-12-14T00:00:00.000Z', 'plan', 'pro', 'exports.monthly', 'create', ?)`,
      )
      .run(after);
    expect((await h.get('/v1/history')).status).toBe(500);
  });

  it('fails closed on a bad value in the earlier snapshot too', async () => {
    h.db
      .prepare(
        `INSERT INTO policy_history (at, subject_kind, subject_id, capability_key, operation, "before")
         VALUES ('2026-12-14T00:00:00.000Z', 'plan', 'pro', 'exports.monthly', 'delete', ?)`,
      )
      .run('{"value":true}');
    expect((await h.get('/v1/history')).status).toBe(500);
  });

  it.each([
    ['the whole history', HISTORY_QUERY, [10, 21], 'INTEGER PRIMARY KEY'],
    ['one subject', SUBJECT_HISTORY_QUERY, ['plan', 'pro', 10, 21], 'policy_history_by_subject'],
  ])('reads %s through an index, without sorting', (_name, sql, values, index) => {
    const steps = h.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values) as { detail: string }[];
    const details = steps.map((step) => step.detail).join('; ');
    expect(details).toContain(index);
    expect(details).not.toContain('TEMP B-TREE');
  });
});
