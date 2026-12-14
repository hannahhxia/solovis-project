// M2-T01: the evaluation route's exact serialized contract and its failures.
import type { BenefitValue, OverrideSnapshot } from '@solovis/shared';
import { once } from 'node:events';
import { connect, type Socket } from 'node:net';
import { Writable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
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

const host = (port: number) => `127.0.0.1:${String(port)}`;

describe('rejections before routing', () => {
  /** Sends raw bytes to a listening app and returns everything it answers. */
  async function raw(bytes: string, receiveTimeoutMs?: number): Promise<string> {
    await app.close();
    app = createApp({
      evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
      ...(receiveTimeoutMs === undefined ? {} : { receiveTimeoutMs }),
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    return new Promise((settle, fail) => {
      let answer = '';
      const socket = connect(port, '127.0.0.1', () => socket.write(bytes));
      socket.on('data', (chunk: Buffer) => (answer += chunk.toString()));
      socket.on('close', () => settle(answer));
      socket.on('error', fail);
    });
  }

  const expectEnvelope = (answer: string, status: number, code: string) => {
    expect(answer).toMatch(new RegExp(`^HTTP/1.1 ${String(status)} `));
    expect(answer.toLowerCase()).toContain('cache-control: no-store');
    expect(answer).toContain(`{"error":{"code":"${code}"`);
  };

  it.each<[string, string, number, string]>([
    ['bytes that are not HTTP', 'GARBAGE\r\n\r\n', 400, 'validation_failed'],
    [
      'oversized headers',
      `GET / HTTP/1.1\r\nhost: x\r\nx: ${'a'.repeat(20_000)}\r\n\r\n`,
      431,
      'payload_too_large',
    ],
    [
      'an unknown expectation',
      'GET / HTTP/1.1\r\nhost: x\r\nexpect: nope\r\n\r\n',
      417,
      'validation_failed',
    ],
  ])('answers %s with the envelope', async (_, bytes, status, code) => {
    expectEnvelope(await raw(bytes), status, code);
  });

  it('closes a half-sent request soon after the receive timeout', async () => {
    const started = Date.now();
    expectEnvelope(await raw('GET / HTTP/1.1\r\nhost: x\r\n', 300), 408, 'request_timeout');
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 40_000);

  it('uses a 10 s receive timeout and 5 s keep-alive by default', () => {
    expect(app.server.requestTimeout).toBe(10_000);
    expect(app.server.headersTimeout).toBe(10_000);
    expect(app.server.keepAliveTimeout).toBe(5_000);
  });

  it('calls an over-long URL segment a parameter problem', async () => {
    expect(await get(url('a'.repeat(1025), 'portfolios.max'))).toMatchObject({
      status: 400,
      body: { error: { details: { issues: [{ path: '/params' }] } } },
    });
  });
});

describe('a connection that fails part way', () => {
  const pause = (ms: number) => new Promise((settle) => setTimeout(settle, ms));
  let port = 0;
  const head = (length: number) =>
    `POST /test-edit HTTP/1.1\r\nhost: ${host(port)}\r\ncontent-type: application/json\r\ncontent-length: ${String(length)}\r\n\r\n`;

  /** A listening app with a route that stands in for an edit, and a client. */
  async function dial(receiveTimeoutMs = 10_000, holdAnswer?: Promise<void>) {
    await app.close();
    app = createApp({
      evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
      receiveTimeoutMs,
    });
    let handled = 0;
    const entered = Promise.withResolvers<void>();
    app.post('/test-edit', () => {
      handled += 1;
      entered.resolve();
      return holdAnswer?.then(() => ({ saved: true })) ?? { saved: true };
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    port = typeof address === 'object' ? (address?.port ?? 0) : 0;
    // Half-open, like a client that never closes its side.
    const socket = connect({ port, host: '127.0.0.1', allowHalfOpen: true });
    let answer = '';
    socket.on('data', (chunk: Buffer) => (answer += chunk.toString()));
    socket.on('error', () => undefined);
    const ended = new Promise((settle) => {
      socket.on('end', settle);
      socket.on('close', settle);
    });
    return {
      socket,
      ended,
      entered: entered.promise,
      answer: () => answer,
      handled: () => handled,
    };
  }

  it('does not answer stray bytes where an edit’s answer is expected', async () => {
    const client = await dial();
    client.socket.write(`${head(2)}{}GARBAGE\r\n\r\n`);
    await client.ended;
    expect(client.answer()).toBe('');
    client.socket.destroy();
  });

  it('still answers stray bytes that follow an answered request', async () => {
    const client = await dial();
    try {
      client.socket.write(`${head(2)}{}`);
      while (!client.answer().includes('{"saved":true}')) await once(client.socket, 'data');
      client.socket.write('GARBAGE\r\n\r\n');
      await client.ended;
      expect(client.answer()).toMatch(/^HTTP\/1\.1 200 [\s\S]*HTTP\/1\.1 400 /);
    } finally {
      client.socket.destroy();
    }
  });

  const unsupported = () => head(0).replace('\r\n\r\n', '\r\nexpect: unsupported\r\n\r\n');

  it.each([false, true])(
    'terminates a pipeline after unsupported Expect (earlier response pending: %s)',
    async (pending) => {
      const release = Promise.withResolvers<void>();
      const client = await dial(10_000, pending ? release.promise : undefined);
      const rejected = once(app.server, 'checkExpectation');
      try {
        const edit = `${head(2)}{}`;
        if (pending) {
          client.socket.write(edit);
          await client.entered;
        }
        client.socket.write(`${unsupported()}${edit}`);
        await rejected;
        release.resolve();
        await client.ended;
        expect(client.answer().match(/HTTP\/1\.1 \d{3}/g)).toStrictEqual(
          pending ? ['HTTP/1.1 200', 'HTTP/1.1 417'] : ['HTTP/1.1 417'],
        );
        expect(client.handled()).toBe(pending ? 1 : 0);
      } finally {
        release.resolve();
        client.socket.destroy();
      }
    },
  );

  it('does not send a stray raw error over a pending response after unsupported Expect', async () => {
    const release = Promise.withResolvers<void>();
    const client = await dial(10_000, release.promise);
    try {
      client.socket.write(`${head(2)}{}`);
      await client.entered;
      client.socket.write(`${unsupported()}GARBAGE\r\n\r\n`);
      await client.ended;
      expect(client.answer()).toBe('');
      expect(client.handled()).toBe(1);
    } finally {
      release.resolve();
      client.socket.destroy();
    }
  });

  it('never runs a request that it timed out', async () => {
    const client = await dial(300);
    client.socket.write(`${head(2)}{`);
    await client.ended;
    expect(client.answer()).toMatch(/^HTTP\/1\.1 408 /);
    client.socket.write('}');
    await pause(200);
    expect(client.handled()).toBe(0);
    client.socket.destroy();
  }, 20_000);

  it('does not let a client that stays connected hold up closing', async () => {
    const client = await dial();
    client.socket.write('GARBAGE\r\n\r\n');
    await client.ended;
    const closed = app.close().then(() => 'closed');
    await expect(Promise.race([closed, pause(2_000).then(() => 'hung')])).resolves.toBe('closed');
    client.socket.destroy();
  });
});

describe('closing', () => {
  it('serves a request whose headers were still arriving, rather than refusing it', async () => {
    const draining = Promise.withResolvers<void>();
    app.addHook('preClose', (done) => {
      draining.resolve();
      done();
    });
    const accepted = once(app.server, 'connection');
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const port = typeof address === 'object' ? (address?.port ?? 0) : 0;
    const socket = connect(port, '127.0.0.1');
    let answer = '';
    socket.on('data', (chunk: Buffer) => (answer += chunk.toString()));
    const closed = once(socket, 'close');
    try {
      const requestLine = `GET ${url(ACCOUNT, 'portfolios.max')} HTTP/1.1\r\n`;
      socket.write(requestLine);
      const [serverSide] = (await accepted) as [Socket];
      while (serverSide.bytesRead < requestLine.length) await setImmediate();
      const stopped = app.close();
      await draining.promise;
      socket.write(`host: ${host(port)}\r\nconnection: close\r\n\r\n`);
      await Promise.all([closed, stopped]);
      expect(answer).toMatch(/^HTTP\/1\.1 200 /);
    } finally {
      socket.destroy();
    }
  }, 20_000);

  it('closes the connection after answering a request whose body was still arriving', async () => {
    const headers = Promise.withResolvers<void>();
    const draining = Promise.withResolvers<void>();
    app.post(
      '/test-body',
      {
        onRequest: (_request, _reply, done) => {
          headers.resolve();
          done();
        },
      },
      () => ({}),
    );
    app.addHook('preClose', (done) => {
      draining.resolve();
      done();
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    const port = typeof address === 'object' ? (address?.port ?? 0) : 0;
    const socket = connect(port, '127.0.0.1');
    let answer = '';
    socket.on('data', (chunk: Buffer) => (answer += chunk.toString()));
    const closed = once(socket, 'close');
    try {
      await once(socket, 'connect');
      socket.write(
        `POST /test-body HTTP/1.1\r\nhost: ${host(port)}\r\ncontent-type: application/json\r\ncontent-length: 2\r\n\r\n`,
      );
      await headers.promise;
      const stopped = app.close();
      await draining.promise;
      socket.write('{}');
      await Promise.all([closed, stopped]);
      expect(answer).toMatch(/^HTTP\/1\.1 200 /);
      expect(answer.toLowerCase()).toContain('connection: close');
    } finally {
      socket.destroy();
    }
  }, 20_000);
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
