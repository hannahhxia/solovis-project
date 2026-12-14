// M3-T03: the conditional remove routes. A refusal must change nothing.
import { OverrideMutationErrorResponse, PlanGrantMutationErrorResponse } from '@solovis/shared';
import { Compile } from 'typebox/compile';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { brokenInvariants, policyState } from '../../../../tests/support/policy-db.js';
import { openDatabase } from '../../src/persistence/connection.js';
import { readHarness } from './read-support.js';

const planError = Compile(PlanGrantMutationErrorResponse);
const overrideError = Compile(OverrideMutationErrorResponse);

let h: ReturnType<typeof readHarness>;

beforeEach(() => {
  h = readHarness();
});
afterEach(async () => {
  await h.shutdown();
});

const PLAN = '/v1/plans/pro/grants/portfolios.max';
const REMOVE = `${PLAN}/remove`;

async function send(method: 'PUT' | 'POST', url: string, payload?: string, headers = {}) {
  const response = await h.app.inject({
    method,
    url,
    headers: { 'content-type': 'application/json', ...headers },
    ...(payload === undefined ? {} : { payload }),
  });
  expect(response.headers['cache-control']).toBe('no-store');
  return { status: response.statusCode, body: response.json<unknown>(), text: response.body };
}

const remove = (url: string, body: object, headers = {}) =>
  send('POST', url, JSON.stringify(body), headers);

/** Refused with this code, in the route's error contract, and nothing changed. */
async function refused(
  url: string,
  payload: string | undefined,
  status: number,
  code: string,
  details: object = {},
  headers = {},
) {
  const before = policyState(h.db);
  const reply = await send('POST', url, payload, headers);
  expect(reply).toMatchObject({
    status,
    body: { error: { code, details: { ...details, outcome: 'not_committed' } } },
  });
  const contract = url.includes('/overrides/') ? overrideError : planError;
  expect([...contract.Errors(reply.body)]).toEqual([]);
  expect(policyState(h.db)).toStrictEqual(before);
  return reply;
}

/** An override whose account's plan also grants the capability, so removal inherits. */
function inheritingOverride() {
  for (const [account, key] of h.manifest.overrides) {
    const [, , planId] = h.manifest.accounts.find(([id]) => id === account) ?? [];
    const grant = h.manifest.planGrants.find(([plan, k]) => plan === planId && k === key);
    if (grant !== undefined) return { account, key, inherited: grant[2] };
  }
  throw new Error('the demo seed has no override over a plan grant');
}

describe('plan grant remove', () => {
  it('deletes the grant, says so and records who and why', async () => {
    const reply = await remove(
      REMOVE,
      { expectedRevision: 0, reason: ' retired ' },
      { 'x-acting-as': 'demo-admin-2' },
    );
    expect([reply.status, reply.text]).toEqual([
      200,
      '{"changed":true,"entry":null,"policyRevision":1}',
    ]);
    const { grants } = (await h.get('/v1/plans/pro')).body as {
      grants: { capabilityKey: string }[];
    };
    expect(grants.map((grant) => grant.capabilityKey)).not.toContain('portfolios.max');
    expect(
      h.db.prepare('SELECT id, operation, actor, reason, "after" FROM policy_history').all(),
    ).toEqual([
      { id: 1, operation: 'delete', actor: 'demo-admin-2', reason: 'retired', after: null },
    ]);
    expect(brokenInvariants(h.db)).toEqual([]);
  });

  it('refuses a repeat, and a token from before the entry was recreated', async () => {
    expect((await remove(REMOVE, { expectedRevision: 0 })).status).toBe(200);
    await refused(REMOVE, '{"expectedRevision":0}', 409, 'revision_conflict', {
      currentEntry: null,
    });
    expect((await send('PUT', PLAN, '{"value":5,"expectedRevision":null}')).status).toBe(201);
    await refused(REMOVE, '{"expectedRevision":0}', 409, 'revision_conflict', {
      currentEntry: { capabilityKey: 'portfolios.max', value: 5, revision: 2 },
    });
    expect((await remove(REMOVE, { expectedRevision: 2 })).status).toBe(200);
    expect(brokenInvariants(h.db)).toEqual([]);
  });
});

describe('override remove', () => {
  it('returns the account to what its plan grants', async () => {
    const { account, key, inherited } = inheritingOverride();
    const url = `/v1/accounts/${account}/overrides/${key}/remove`;
    const reply = await remove(
      url,
      { expectedRevision: 0, reason: 'back to plan' },
      { 'x-acting-as': 'demo-admin-1' },
    );
    expect(reply.body).toEqual({ changed: true, entry: null, policyRevision: 1 });
    expect(h.db.prepare('SELECT actor, reason FROM policy_history').all()).toEqual([
      { actor: 'demo-admin-1', reason: 'back to plan' },
    ]);
    expect((await h.get(`/v1/accounts/${account}/entitlements/${key}`)).body).toMatchObject({
      allowed: true,
      value: inherited,
      explanation: { source: 'plan', override: null },
    });
    await refused(url, '{"expectedRevision":0}', 409, 'revision_conflict', { currentEntry: null });
    expect(brokenInvariants(h.db)).toEqual([]);
  });
});

describe('refused removals', () => {
  it.each([
    ['no body', undefined],
    ['an empty object', '{}'],
    ['a null token', '{"expectedRevision":null}'],
    ['a text token', '{"expectedRevision":"0"}'],
    ['a negative token', '{"expectedRevision":-1}'],
    ['a fractional token', '{"expectedRevision":0.0}'],
    ['an exponent token', '{"expectedRevision":0e0}'],
    ['a token too large to be exact', '{"expectedRevision":9007199254740993}'],
    ['a value', '{"expectedRevision":0,"value":1}'],
    ['an effect', '{"expectedRevision":0,"effect":"revoke"}'],
    ['a null reason', '{"expectedRevision":0,"reason":null}'],
    ['a blank reason', '{"expectedRevision":0,"reason":"  "}'],
    ['a long reason', `{"expectedRevision":0,"reason":"${'a'.repeat(501)}"}`],
    ['broken JSON', '{"expectedRevision":0'],
    ['a poisoned key', '{"expectedRevision":0,"__proto__":{}}'],
  ])('is a 400 for %s', async (_name, payload) => {
    await refused(REMOVE, payload, 400, 'validation_failed');
  });

  it('refuses an unknown actor, a query, another content type and an oversized body', async () => {
    const body = '{"expectedRevision":0}';
    await refused(REMOVE, body, 400, 'validation_failed', {}, { 'x-acting-as': 'mallory' });
    await refused(`${REMOVE}?x=1`, body, 400, 'validation_failed');
    await refused(
      REMOVE,
      body,
      415,
      'unsupported_media_type',
      {},
      { 'content-type': 'text/plain' },
    );
    await refused(REMOVE, `{"reason":"${'a'.repeat(20_000)}"}`, 413, 'payload_too_large');
  });

  it.each([
    ['/v1/plans/nope/grants/portfolios.max/remove', 'plan_not_found'],
    ['/v1/plans/nope/grants/nope/remove', 'plan_not_found'],
    ['/v1/plans/pro/grants/nope/remove', 'capability_not_found'],
    ['/v1/accounts/nope/overrides/portfolios.max/remove', 'account_not_found'],
    ['/v1/accounts/acct_000001/overrides/nope/remove', 'capability_not_found'],
  ])('is a 404 for %s', async (url, code) => {
    await refused(url, '{"expectedRevision":0}', 404, code);
  });

  it('checks the request before the database', async () => {
    await refused('/v1/plans/nope/grants/nope/remove', '{}', 400, 'validation_failed');
  });

  it('is a conflict, not a success, for an entry that never existed', async () => {
    h.db.exec(
      "DELETE FROM plan_grants WHERE plan_id = 'pro' AND capability_key = 'portfolios.max'",
    );
    await refused(REMOVE, '{"expectedRevision":7}', 409, 'revision_conflict', {
      currentEntry: null,
    });
  });

  it('says not_committed when a lock keeps the removal out', async () => {
    const other = openDatabase(h.file);
    other.exec('BEGIN IMMEDIATE');
    try {
      await refused(REMOVE, '{"expectedRevision":0}', 503, 'storage_unavailable');
    } finally {
      other.exec('ROLLBACK');
      other.close();
    }
  });

  it.each(['DELETE', 'PUT', 'PATCH'] as const)('has no %s on the remove path', async (method) => {
    const before = policyState(h.db);
    expect((await h.app.inject({ method, url: REMOVE })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'DELETE', url: PLAN })).statusCode).toBe(404);
    expect(policyState(h.db)).toStrictEqual(before);
  });
});
