// M2-T01: the evaluation route's exact serialized contract and its failures.
import type { BenefitValue, OverrideSnapshot } from '@solovis/shared';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { demoDatabase } from '../../../../tests/support/policy-db.js';
import { createApp } from '../../src/app.js';
import { createEvaluationRepository } from '../../src/persistence/evaluation.js';
import { createEvaluationService, type EvaluationService } from '../../src/services/evaluation.js';
import { createManagementService } from '../../src/services/management.js';

const MAX = Number.MAX_SAFE_INTEGER;
const ACCOUNT = 'acct_000003';

let demo: ReturnType<typeof demoDatabase>;
let logs: string;
let app: ReturnType<typeof createApp>;

const start = (evaluation: EvaluationService) =>
  createApp({
    evaluation,
    logger: {
      level: 'info',
      stream: new Writable({
        write(chunk: Buffer, _encoding, done) {
          logs += chunk.toString();
          done();
        },
      }),
    },
  });

beforeEach(() => {
  demo = demoDatabase();
  logs = '';
  app = start(createEvaluationService(createEvaluationRepository(demo.db)));
});
afterEach(async () => {
  await app.close();
  demo.close();
});

const url = (accountId: string, key: string) => `/v1/accounts/${accountId}/entitlements/${key}`;

async function get(path: string) {
  const response = await app.inject({ method: 'GET', url: path });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
  return { status: response.statusCode, body: response.json<unknown>(), text: response.body };
}

/** Sets the account's plan grant and override for a capability, directly. */
function arrange(key: string, grant: BenefitValue | null, override: OverrideSnapshot | null) {
  demo.db.prepare("DELETE FROM plan_grants WHERE plan_id = 'pro' AND capability_key = ?").run(key);
  demo.db
    .prepare('DELETE FROM account_overrides WHERE account_id = ? AND capability_key = ?')
    .run(ACCOUNT, key);
  if (grant !== null) {
    demo.db
      .prepare("INSERT INTO plan_grants VALUES ('pro', ?, ?, 0)")
      .run(key, JSON.stringify(grant));
  }
  if (override !== null) {
    const value = override.effect === 'grant' ? JSON.stringify(override.value) : null;
    demo.db
      .prepare('INSERT INTO account_overrides VALUES (?, ?, ?, ?, 0)')
      .run(ACCOUNT, key, override.effect, value);
  }
}

const CASES: [type: string, key: string, plan: BenefitValue, override: BenefitValue][] = [
  ['boolean', 'reports.export', true, true],
  ['integer', 'portfolios.max', 0, MAX],
  ['integer', 'portfolios.max', MAX, 0],
  ['enum', 'support.tier', 'community', 'priority'],
];

describe.each(CASES)('a %s capability (%s, plan %j, override %j)', (type, key, plan, override) => {
  const grant: OverrideSnapshot = { effect: 'grant', value: override };
  const revoke: OverrideSnapshot = { effect: 'revoke' };

  it.each<[string, BenefitValue | null, OverrideSnapshot | null]>([
    ['plan grant', plan, null],
    ['no grant', null, null],
    ['override grant over a plan grant', plan, grant],
    ['override grant alone', null, grant],
    ['revoke over a plan grant', plan, revoke],
    ['revoke alone', null, revoke],
  ])('serializes exactly: %s', async (_, planValue, over) => {
    arrange(key, planValue, over);
    const value = over === null ? planValue : over.effect === 'grant' ? over.value : null;
    expect(await get(url(ACCOUNT, key))).toMatchObject({ status: 200 });
    expect((await get(url(ACCOUNT, key))).body).toStrictEqual({
      accountId: ACCOUNT,
      capability: key,
      type,
      allowed: value !== null,
      value,
      explanation: {
        source: over !== null ? 'override' : planValue !== null ? 'plan' : 'default',
        plan: { id: 'pro', grant: planValue === null ? null : { value: planValue } },
        override: over,
      },
      policyRevision: 0,
    });
  });
});

describe('after an edit', () => {
  it('shows the new revision and value, and no actor or reason', async () => {
    createManagementService({ db: demo.db, actors: ['demo-admin-1'] }).edit({
      subjectKind: 'account',
      subjectId: ACCOUNT,
      capabilityKey: 'portfolios.max',
      after: { effect: 'grant', value: 7 },
      expectedRevision: null,
      actor: 'demo-admin-1',
      reason: 'secret deal',
    });
    const response = await get(url(ACCOUNT, 'portfolios.max'));
    expect(response.body).toMatchObject({ value: 7, policyRevision: 1 });
    expect(response.text).not.toMatch(/secret|demo-admin/);
  });
});

describe('refusals', () => {
  const error = (code: string) => ({ error: { code, details: {} } });

  it.each([
    ['acct_999999', 'portfolios.max', 'account_not_found'],
    [ACCOUNT, 'nope', 'capability_not_found'],
    ['acct_999999', 'nope', 'capability_not_found'],
  ])('answers 404 for %s / %s', async (accountId, key, code) => {
    const response = await get(url(accountId, key));
    expect(response).toMatchObject({ status: 404, body: error(code) });
    expect(response.text).not.toContain('allowed');
  });

  it.each([
    ['ACCT_000001', 'portfolios.max', '/params/accountId'],
    ['a'.repeat(129), 'portfolios.max', '/params/accountId'],
    [ACCOUNT, "x'--", '/params/capabilityKey'],
    [ACCOUNT, 'portfolios.max?debug=1', '/query'],
  ])('answers 400 for %s / %s', async (accountId, key, path) => {
    const response = await get(url(accountId, key));
    expect(response).toMatchObject({
      status: 400,
      body: { error: { code: 'validation_failed', details: { issues: [{ path }] } } },
    });
  });

  it('uses the envelope for unknown routes and malformed URLs', async () => {
    expect(await get('/v1/nothing')).toMatchObject({
      status: 404,
      body: error('route_not_found'),
    });
    expect(await get('/v1/accounts/%zz/entitlements/x')).toMatchObject({
      status: 400,
      body: { error: { code: 'validation_failed' } },
    });
  });

  it('answers 500, not a denial, for corrupt policy, without quoting it', async () => {
    demo.db.exec(
      `UPDATE plan_grants SET value = '"leak-me"' WHERE capability_key = 'portfolios.max'`,
    );
    const response = await get(url(ACCOUNT, 'portfolios.max'));
    expect(response).toMatchObject({ status: 500, body: error('internal_error') });
    expect(response.text + logs).not.toContain('leak-me');
    expect(logs).toContain('InvalidStoredDataError');
  });

  it('answers 503, not a denial, when storage is unavailable', async () => {
    demo.db.close();
    const response = await get(url(ACCOUNT, 'portfolios.max'));
    expect(response).toMatchObject({ status: 503, body: error('storage_unavailable') });
  });

  it('answers 500 without leaking when a body does not fit the schema', async () => {
    await app.close();
    const real = createEvaluationService(createEvaluationRepository(demo.db));
    app = start({
      evaluate(accountId, key) {
        const result = real.evaluate(accountId, key);
        if (result.status !== 'ok') return result;
        return { status: 'ok', body: Object.assign({}, result.body, { reason: 'leak-me' }) };
      },
    });
    const response = await get(url(ACCOUNT, 'portfolios.max'));
    expect(response).toMatchObject({ status: 500, body: error('internal_error') });
    expect(response.text).not.toContain('leak-me');
  });
});

describe('logging', () => {
  it('logs no successful evaluation, and failures by route template', async () => {
    await get(url(ACCOUNT, 'portfolios.max'));
    expect(logs).toBe('');
    await get(url('acct_999999', 'portfolios.max'));
    expect(logs).toContain('/v1/accounts/:accountId/entitlements/:capabilityKey');
    expect(logs).not.toContain('acct_999999');
  });
});
