// M2-T03: the edit routes' exact contracts, over raw request bytes.
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  demoDatabase,
  brokenInvariants,
  policyState,
} from '../../../../tests/support/policy-db.js';
import { createApp } from '../../src/app.js';
import { BodyError, parseMutationBody } from '../../src/http/body.js';
import { openDatabase } from '../../src/persistence/connection.js';
import { createEvaluationRepository } from '../../src/persistence/evaluation.js';
import { createEvaluationService } from '../../src/services/evaluation.js';
import {
  createManagementService,
  type EditOutcome,
  type ManagementHooks,
} from '../../src/services/management.js';

const MAX = Number.MAX_SAFE_INTEGER;
const ACCOUNT = 'acct_000003';
const planUrl = (key: string, plan = 'pro') => `/v1/plans/${plan}/grants/${key}`;
const overrideUrl = (key: string, account = ACCOUNT) => `/v1/accounts/${account}/overrides/${key}`;

let demo: ReturnType<typeof demoDatabase>;
let logs: string;
let app: ReturnType<typeof createApp>;

function build(hooks?: ManagementHooks, wrap?: (outcome: EditOutcome) => EditOutcome) {
  const real = createManagementService({
    db: demo.db,
    actors: ['demo-admin-1'],
    ...(hooks === undefined ? {} : { hooks }),
  });
  return createApp({
    evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
    management: wrap === undefined ? real : { edit: (edit) => wrap(real.edit(edit)) },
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
}

beforeEach(() => {
  demo = demoDatabase();
  demo.db.exec(
    "DELETE FROM plan_grants WHERE plan_id = 'pro' AND capability_key = 'exports.monthly'",
  );
  logs = '';
  app = build();
});
afterEach(async () => {
  await app.close();
  demo.close();
});

async function put(url: string, payload: string | Buffer | object, headers = {}) {
  const raw = typeof payload === 'string' || Buffer.isBuffer(payload);
  const response = await app.inject({
    method: 'PUT',
    url,
    headers: { 'content-type': 'application/json', ...headers },
    payload: raw ? payload : JSON.stringify(payload),
  });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
  return { status: response.statusCode, body: response.json<unknown>(), text: response.body };
}

async function evaluate(account: string, key: string) {
  const response = await app.inject(`/v1/accounts/${account}/entitlements/${key}`);
  return response.json<{ value: unknown; policyRevision: number }>();
}

const refusal = (code: string, extra: object = {}) => ({
  error: { code, details: { ...extra, outcome: 'not_committed' } },
});

/** The request is refused and neither policy nor history changes. */
async function refused(
  url: string,
  payload: string | Buffer | object,
  status: number,
  expected: object,
  headers = {},
) {
  const before = policyState(demo.db);
  const response = await put(url, payload, headers);
  expect(response).toMatchObject({ status, body: expected });
  expect(policyState(demo.db)).toStrictEqual(before);
  return response;
}

describe('plan grant PUT', () => {
  it('creates, updates and repeats, visible to the next evaluation', async () => {
    const url = planUrl('exports.monthly');
    expect(await put(url, { value: 0, expectedRevision: null })).toMatchObject({
      status: 201,
      body: {
        changed: true,
        entry: { capabilityKey: 'exports.monthly', value: 0, revision: 1 },
        policyRevision: 1,
      },
    });
    expect(await evaluate(ACCOUNT, 'exports.monthly')).toMatchObject({ value: 0 });
    const updated = await put(url, `{"value":${String(MAX)},"expectedRevision":1}`);
    expect(updated).toMatchObject({ status: 200, body: { changed: true, policyRevision: 2 } });
    expect(updated.text).toContain(`"value":${String(MAX)}`);
    expect(await evaluate(ACCOUNT, 'exports.monthly')).toMatchObject({ value: MAX });
    const repeated = await put(url, { value: MAX, expectedRevision: 2, reason: 'again' });
    expect(repeated.body).toStrictEqual({
      changed: false,
      entry: { capabilityKey: 'exports.monthly', value: MAX, revision: 2 },
      policyRevision: 2,
    });
    expect(brokenInvariants(demo.db)).toStrictEqual([]);
  });

  it('accepts the seeded token 0 and records the actor and reason, but returns neither', async () => {
    const response = await put(
      planUrl('portfolios.max'),
      { value: 26, expectedRevision: 0, reason: ' secret deal ' },
      { 'x-acting-as': 'demo-admin-1' },
    );
    expect(response.status).toBe(200);
    expect(response.text + logs).not.toMatch(/secret|demo-admin/);
    expect(demo.db.prepare('SELECT actor, reason FROM policy_history').raw().all()).toStrictEqual([
      ['demo-admin-1', 'secret deal'],
    ]);
  });
});

describe('override PUT', () => {
  it.each<[string, object]>([
    ['grant', { effect: 'grant', value: 7 }],
    ['revoke', { effect: 'revoke' }],
  ])('records who made a %s and why', async (_, change) => {
    const response = await put(
      overrideUrl('exports.monthly'),
      { ...change, expectedRevision: null, reason: ' secret deal ' },
      { 'x-acting-as': 'demo-admin-1' },
    );
    expect(response.status).toBe(201);
    expect(response.text + logs).not.toMatch(/secret|demo-admin/);
    expect(demo.db.prepare('SELECT actor, reason FROM policy_history').raw().all()).toStrictEqual([
      ['demo-admin-1', 'secret deal'],
    ]);
  });

  it('grants and revokes without touching anyone else', async () => {
    const neighbor = demo.fixtures.sharingAccountIds[0] ?? '';
    const others = async () => [
      await evaluate(neighbor, 'exports.monthly'),
      await evaluate(ACCOUNT, 'portfolios.max'),
    ];
    const before = (await others()).map((decision) => decision.value);

    const url = overrideUrl('exports.monthly');
    expect(await put(url, { effect: 'grant', value: 7, expectedRevision: null })).toMatchObject({
      status: 201,
      body: { entry: { effect: 'grant', value: 7, revision: 1 } },
    });
    expect(await evaluate(ACCOUNT, 'exports.monthly')).toMatchObject({ value: 7 });
    // Compared while the grant is in force: a leaked revoke would look unchanged.
    expect((await others()).map((decision) => decision.value)).toStrictEqual(before);
    const revoked = await put(url, { effect: 'revoke', expectedRevision: 1 });
    expect(revoked.body).toStrictEqual({
      changed: true,
      entry: { capabilityKey: 'exports.monthly', effect: 'revoke', revision: 2 },
      policyRevision: 2,
    });
    expect(await evaluate(ACCOUNT, 'exports.monthly')).toMatchObject({ value: null });
    expect((await others()).map((decision) => decision.value)).toStrictEqual(before);
  });
});

describe('numbers must be written as non-negative safe integers', () => {
  const TOKENS = [
    '9007199254740991.4',
    '1e-400',
    '9007199254740992',
    '1.0',
    '1e3',
    '-0',
    '-1',
    '1E400',
  ];

  it.each(TOKENS)('refuses value %s', async (token) => {
    await refused(
      planUrl('portfolios.max'),
      `{"value":${token},"expectedRevision":0}`,
      400,
      refusal('validation_failed', { issues: [{ path: '/body/value' }] }),
    );
  });

  it.each(TOKENS)('refuses expectedRevision %s', async (token) => {
    await refused(
      planUrl('portfolios.max'),
      `{"value":26,"expectedRevision":${token}}`,
      400,
      refusal('validation_failed', { issues: [{ path: '/body/expectedRevision' }] }),
    );
  });

  it('judges the last of duplicate keys', async () => {
    await refused(
      planUrl('portfolios.max'),
      '{"value":26,"value":1e-400,"expectedRevision":0}',
      400,
      refusal('validation_failed', { issues: [{ path: '/body/value' }] }),
    );
  });
});

describe('refused bodies', () => {
  const plan = planUrl('portfolios.max');
  const override = overrideUrl('portfolios.max');

  it.each<[string, string, string | Buffer]>([
    ['a numeric string for an integer', plan, '{"value":"5","expectedRevision":0}'],
    ['a string token', plan, '{"value":5,"expectedRevision":"0"}'],
    [
      'a boolean string',
      overrideUrl('reports.export'),
      '{"effect":"grant","value":"true","expectedRevision":null}',
    ],
    ['false as a benefit', plan, '{"value":false,"expectedRevision":0}'],
    ['a null value', plan, '{"value":null,"expectedRevision":0}'],
    ['a revoke with a value', override, '{"effect":"revoke","value":1,"expectedRevision":null}'],
    [
      'a revoke with a null value',
      override,
      '{"effect":"revoke","value":null,"expectedRevision":null}',
    ],
    ['a grant without a value', override, '{"effect":"grant","expectedRevision":null}'],
    ['an unknown effect', override, '{"effect":"deny","expectedRevision":null}'],
    ['an unknown property', plan, '{"value":5,"expectedRevision":0,"note":"x"}'],
    ['a missing token', plan, '{"value":5}'],
    ['a null reason', plan, '{"value":5,"expectedRevision":0,"reason":null}'],
    ['a blank reason', plan, '{"value":5,"expectedRevision":0,"reason":"  "}'],
    ['an unpaired surrogate', plan, '{"value":5,"expectedRevision":0,"reason":"\\ud800"}'],
    ['a prototype key', plan, '{"value":5,"expectedRevision":0,"__proto__":{"polluted":true}}'],
    [
      'a constructor key',
      plan,
      '{"value":5,"expectedRevision":0,"constructor":{"prototype":{"polluted":true}}}',
    ],
    ['an array', plan, '[1]'],
    ['broken JSON', plan, '{"value":'],
    ['nothing', plan, ''],
    [
      // Otherwise a valid edit: lenient decoding would store a replacement character.
      'bytes that are not UTF-8',
      plan,
      Buffer.concat([
        Buffer.from('{"value":5,"expectedRevision":0,"reason":"'),
        Buffer.from([0xff]),
        Buffer.from('"}'),
      ]),
    ],
  ])('refuses %s', async (_, url, payload) => {
    await refused(url, payload, 400, refusal('validation_failed'));
    expect('polluted' in Object.prototype).toBe(false);
  });

  it('refuses another content type and an oversized body', async () => {
    const body = '{"value":5,"expectedRevision":0}';
    await refused(plan, body, 415, refusal('unsupported_media_type'), {
      'content-type': 'text/plain',
    });
    await refused(plan, `{"reason":"${'x'.repeat(17_000)}"}`, 413, refusal('payload_too_large'));
  });

  it.each(['someone', '', 'demo-admin-1, demo-admin-1'])('refuses the actor %j', async (actor) => {
    await refused(
      plan,
      { value: 5, expectedRevision: 0 },
      400,
      refusal('validation_failed', { issues: [{ path: '/headers/x-acting-as' }] }),
      { 'x-acting-as': actor },
    );
  });

  it('refuses bad path and query parameters', async () => {
    const body = { value: 5, expectedRevision: 0 };
    await refused(planUrl('portfolios.max', 'PRO'), body, 400, refusal('validation_failed'));
    await refused(`${plan}?force=1`, body, 400, refusal('validation_failed'));
    await refused(
      `${overrideUrl('portfolios.max')}?force=1`,
      { effect: 'revoke', expectedRevision: null },
      400,
      refusal('validation_failed'),
    );
  });
});

describe('the body parser', () => {
  // The schema would also refuse these; the parser must not depend on that.
  it.each([
    '{"__proto__":{"polluted":true}}',
    '{"reason":{"__proto__":{}}}',
    '{"constructor":{"prototype":{"polluted":true}}}',
  ])('refuses %s', (text) => {
    expect(() => parseMutationBody(Buffer.from(text))).toThrow(BodyError);
  });
});

describe('references and conflicts', () => {
  const body = { value: 5, expectedRevision: 0 };

  it('names the unknown subject before the unknown capability', async () => {
    await refused(planUrl('nope', 'nope'), body, 404, refusal('plan_not_found'));
    await refused(planUrl('nope'), body, 404, refusal('capability_not_found'));
    await refused(
      overrideUrl('nope', 'acct_999999'),
      { effect: 'revoke', expectedRevision: null },
      404,
      refusal('account_not_found'),
    );
  });

  it('returns the current entry, or null, on a conflict', async () => {
    await refused(
      planUrl('portfolios.max'),
      { value: 5, expectedRevision: null },
      409,
      refusal('already_exists', {
        currentEntry: { capabilityKey: 'portfolios.max', value: 25, revision: 0 },
      }),
    );
    await refused(
      planUrl('portfolios.max'),
      { value: 5, expectedRevision: 9 },
      409,
      refusal('revision_conflict', { currentEntry: { value: 25 } }),
    );
    await refused(
      overrideUrl('exports.monthly'),
      { effect: 'revoke', expectedRevision: 4 },
      409,
      refusal('revision_conflict', { currentEntry: null }),
    );
  });
});

describe('logs of refused edits', () => {
  it.each<[number, string, object]>([
    [409, planUrl('portfolios.max'), { value: 5, expectedRevision: 9 }],
    [404, planUrl('nope'), { value: 5, expectedRevision: null }],
    [400, planUrl('portfolios.max'), { value: -1, expectedRevision: 0 }],
    [400, planUrl('portfolios.max'), { value: true, expectedRevision: 0 }],
  ])('hold no reason or actor after a %i', async (status, url, body) => {
    const response = await put(
      url,
      { ...body, reason: 'secret deal' },
      { 'x-acting-as': 'demo-admin-1' },
    );
    expect(response.status).toBe(status);
    expect(logs).toContain('request failed');
    expect(response.text + logs).not.toMatch(/secret|demo-admin/);
  });
});

describe('failures', () => {
  const url = planUrl('portfolios.max');
  const body = { value: 26, expectedRevision: 0, reason: 'leak-me' };
  const stored = () =>
    demo.db
      .prepare("SELECT value FROM plan_grants WHERE plan_id = 'pro' AND capability_key = ?")
      .pluck()
      .get('portfolios.max');
  const boom = () => {
    throw new Error('leak-me');
  };
  const restart = async (next: ReturnType<typeof createApp>) => {
    await app.close();
    app = next;
  };

  it('never serializes a field the contract does not have', async () => {
    await restart(
      build(undefined, (outcome) =>
        outcome.status === 'committed'
          ? { ...outcome, entry: Object.assign({}, outcome.entry, { extra: 'leak-me' }) }
          : outcome,
      ),
    );
    const response = await put(url, body);
    expect(response.status).toBe(200);
    expect(response.text).not.toContain('leak-me');
  });

  it('says not_committed when a lock keeps the edit out', async () => {
    const other = openDatabase(demo.file);
    other.exec('BEGIN IMMEDIATE');
    await refused(url, body, 503, refusal('storage_unavailable'));
    other.exec('ROLLBACK');
    other.close();
    expect(logs).not.toContain('leak-me');
  });

  it('says not_committed when a failed write is rolled back', async () => {
    await restart(build({ afterPolicy: boom }));
    await refused(url, body, 500, refusal('internal_error'));
    expect(logs).not.toContain('leak-me');
  });

  it.each<[string, () => ReturnType<typeof createApp>]>([
    ['the acknowledgement is lost after commit', () => build({ afterCommit: boom })],
    [
      'the response does not fit its schema',
      () =>
        build(undefined, (outcome) =>
          outcome.status === 'committed'
            ? { ...outcome, entry: { capabilityKey: 'leak-me', revision: 1 } as never }
            : outcome,
        ),
    ],
    [
      'something carrying a client status throws after the commit',
      () =>
        build(undefined, () => {
          throw Object.assign(new Error('leak-me'), { statusCode: 400 });
        }),
    ],
    [
      'something shaped like a validation failure throws after the commit',
      () =>
        build(undefined, () => {
          throw Object.assign(new Error('leak-me'), { validation: [] });
        }),
    ],
    ['something throws after the commit', () => build(undefined, () => boom())],
  ])('says unknown when %s', async (_, make) => {
    await restart(make());
    const response = await put(url, body);
    expect(response).toMatchObject({
      status: 500,
      body: { error: { code: 'internal_error', details: { outcome: 'unknown' } } },
    });
    expect(stored()).toBe('26');
    expect(response.text + logs).not.toContain('leak-me');
  });
});
