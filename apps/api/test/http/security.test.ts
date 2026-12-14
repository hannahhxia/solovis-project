// M3-T05: the local browser safeguards (D17, O19, O20), over real connections.
import { PlanGrantMutationErrorResponse, ReadErrorResponse } from '@solovis/shared';
import type { IncomingMessage } from 'node:http';
import { Compile } from 'typebox/compile';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { policyState } from '../../../../tests/support/policy-db.js';
import { ConfigurationError, HOST, readConfig } from '../../src/config.js';
import { createLocalGuard, SECURITY_HEADERS } from '../../src/http/security.js';
import { operationsHarness, type HarnessOptions } from './operations-support.js';

const editError = Compile(PlanGrantMutationErrorResponse);
const readError = Compile(ReadErrorResponse);

let h: ReturnType<typeof operationsHarness>;
let port: number;

async function start(options?: HarnessOptions) {
  h = operationsHarness(options);
  h.app.get('/page', () => ({ page: true }));
  port = await h.listen();
}
beforeEach(() => start());
afterEach(async () => {
  await h.shutdown();
});

const PLAN = '/v1/plans/pro/grants/portfolios.max';
const EVALUATION = '/v1/accounts/acct_000001/entitlements/portfolios.max';
const EDIT = '{"value":1,"expectedRevision":0}';

interface Sent {
  readonly method?: string;
  readonly url?: string;
  /** Replaces the correct `Host`; `null` sends none. */
  readonly host?: string | null;
  readonly headers?: readonly string[];
  readonly body?: string;
  readonly version?: string;
}

async function send({ method = 'GET', url = EVALUATION, host, headers = [], body, version }: Sent) {
  const lines = [
    `${method} ${url} HTTP/${version ?? '1.1'}`,
    ...(host === null ? [] : [`host: ${host ?? `127.0.0.1:${String(port)}`}`]),
    'connection: close',
    ...(body === undefined ? [] : [`content-length: ${String(Buffer.byteLength(body))}`]),
    ...headers,
  ];
  const answer = await h.raw(port, `${lines.join('\r\n')}\r\n\r\n${body ?? ''}`);
  const boundary = answer.indexOf('\r\n\r\n');
  const head = answer.slice(0, boundary).toLowerCase();
  const text = answer.slice(boundary + 4);
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return { status: Number(answer.slice(9, 12)), head, body: JSON.parse(json) as unknown };
}

const json = 'content-type: application/json';
const origin = (name = '127.0.0.1', at = port) => `origin: http://${name}:${String(at)}`;

/** Refused, in the route's error contract, with nothing read, written or echoed. */
async function refused(sent: Sent, reason: string) {
  const before = policyState(h.db);
  const reply = await send(sent);
  const edit = sent.method === 'PUT' || sent.method === 'POST';
  expect(reply.status).toBe(403);
  expect(reply.body).toEqual({
    error: {
      code: 'forbidden',
      message: expect.any(String) as string,
      details: edit ? { outcome: 'not_committed' } : {},
    },
  });
  expect([...(edit ? editError : readError).Errors(reply.body)]).toEqual([]);
  expect(reply.head).toContain('cache-control: no-store');
  expect(reply.head).not.toContain('access-control');
  expect(policyState(h.db)).toStrictEqual(before);
  expect(h.lines().filter((line) => line['reason'] !== undefined)).toMatchObject([{ reason }]);
}

describe('Host', () => {
  it.each(['127.0.0.1', 'localhost'])('accepts %s on the listening port', async (name) => {
    expect((await send({ host: `${name}:${String(port)}` })).status).toBe(200);
  });

  it.each<[string, (at: number) => string | null]>([
    ['none', () => null],
    ['empty', () => ''],
    ['a foreign name', (at) => `evil.example:${String(at)}`],
    ['a rebinding look-alike', (at) => `127.0.0.1.evil.example:${String(at)}`],
    ['no port', () => '127.0.0.1'],
    ['another port', (at) => `127.0.0.1:${String(at + 1)}`],
    ['another address', (at) => `0.0.0.0:${String(at)}`],
    ['IPv6 loopback', (at) => `[::1]:${String(at)}`],
    ['a trailing dot', (at) => `localhost.:${String(at)}`],
    ['user information', (at) => `evil@127.0.0.1:${String(at)}`],
    ['two names', (at) => `127.0.0.1:${String(at)}, evil.example`],
  ])('refuses %s', async (_name, host) => {
    await refused({ host: host(port) }, 'host');
  });

  it('refuses a second Host header, whichever comes first', async () => {
    await refused({ headers: ['host: evil.example'] }, 'host');
  });

  it('refuses a request without one under HTTP/1.0 too', async () => {
    await refused({ host: null, version: '1.0' }, 'host');
  });

  it('takes no notice of forwarding headers', async () => {
    const good = `127.0.0.1:${String(port)}`;
    const forwarded = (value: string) => [
      `x-forwarded-host: ${value}`,
      `forwarded: host=${value}`,
      'x-forwarded-proto: https',
    ];
    expect((await send({ headers: forwarded('evil.example') })).status).toBe(200);
    await refused({ host: 'evil.example', headers: forwarded(good) }, 'host');
  });

  it('guards reads, health, unknown routes and edits alike', async () => {
    for (const sent of [
      { url: '/v1/history' },
      { url: '/health/ready' },
      { url: '/v1/nothing' },
      { url: '/page' },
      { method: 'PUT', url: PLAN, headers: [json], body: EDIT },
      { method: 'POST', url: `${PLAN}/remove`, headers: [json], body: '{"expectedRevision":0}' },
    ]) {
      expect((await send({ ...sent, host: 'evil.example' })).status).toBe(403);
    }
    expect(policyState(h.db).history).toEqual([]);
  });
});

describe('Origin', () => {
  const edit = (...headers: string[]): Sent => ({
    method: 'PUT',
    url: PLAN,
    headers: [json, ...headers],
    body: EDIT,
  });

  it('accepts the listener’s own origin under either name, and none at all', async () => {
    expect((await send(edit(origin()))).status).toBe(200);
    const local = `localhost:${String(port)}`;
    expect((await send({ host: local, headers: [origin('localhost')] })).status).toBe(200);
    expect((await send({})).status).toBe(200);
  });

  it.each<[string, (at: number) => string[]]>([
    ['another site', () => ['origin: https://evil.example']],
    ['an opaque origin', () => ['origin: null']],
    ['an empty origin', () => ['origin: ']],
    ['another port on this machine', (at) => [`origin: http://127.0.0.1:${String(at + 1)}`]],
    ['the other loopback name', (at) => [`origin: http://localhost:${String(at)}`]],
    ['https', (at) => [`origin: https://127.0.0.1:${String(at)}`]],
    ['a path', (at) => [`origin: http://127.0.0.1:${String(at)}/`]],
    ['a second origin', () => [origin(), 'origin: https://evil.example']],
    ['the development UI, not configured', () => ['origin: http://127.0.0.1:5173']],
  ])('refuses %s', async (_name, headers) => {
    await refused(edit(...headers(port)), 'origin');
  });

  it('refuses a cross-origin form and preflight before reading anything', async () => {
    const form = {
      method: 'POST',
      url: `${PLAN}/remove`,
      headers: ['origin: https://evil.example', 'content-type: text/plain'],
      body: 'expectedRevision=0',
    };
    expect((await send(form)).status).toBe(403);
    const preflight = await send({
      method: 'OPTIONS',
      url: PLAN,
      headers: ['origin: https://evil.example', 'access-control-request-method: PUT'],
    });
    expect([preflight.status, preflight.head.includes('access-control')]).toEqual([403, false]);
    expect(policyState(h.db).history).toEqual([]);
  });

  it('grants no cross-origin permission even to its own origin', async () => {
    const reply = await send({ method: 'OPTIONS', url: PLAN, headers: [origin()] });
    expect([reply.status, reply.head.includes('access-control')]).toEqual([404, false]);
    expect((await send({ headers: [origin()] })).head).not.toContain('access-control');
  });

  it.each(['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x'])(
    'still takes only JSON edits when no Origin is sent: %s',
    async (type) => {
      const sent = { method: 'PUT', url: PLAN, headers: [`content-type: ${type}`], body: EDIT };
      expect((await send(sent)).status).toBe(415);
      expect(policyState(h.db).history).toEqual([]);
    },
  );

  it('accepts the development UI only when its port is configured', async () => {
    await h.shutdown();
    await start({ devUiPort: 5173 });
    for (const name of ['127.0.0.1', 'localhost']) {
      expect((await send({ headers: [origin(name, 5173)] })).status).toBe(200);
    }
    expect((await send({ headers: [origin()] })).status).toBe(200);
    await refused({ headers: [origin('127.0.0.1', 5174)] }, 'origin');
  });
});

describe('Sec-Fetch-Site', () => {
  it.each([EVALUATION, '/v1/history', '/health/ready', '/v1/nothing'])(
    'refuses a cross-site request for %s, even without an Origin',
    async (url) => {
      await refused({ url, headers: ['sec-fetch-site: cross-site'] }, 'cross_site');
    },
  );

  it.each(['same-origin', 'same-site', 'none'])('allows %s', async (site) => {
    expect((await send({ headers: [`sec-fetch-site: ${site}`] })).status).toBe(200);
  });

  it('leaves pages linkable from other sites', async () => {
    const sent = { url: '/page', headers: ['sec-fetch-site: cross-site'] };
    expect((await send(sent)).status).toBe(200);
  });
});

describe('response headers', () => {
  it('forbids sniffing and framing on successes, errors and early rejections', async () => {
    const replies = [
      await send({}),
      await send({ url: '/health/live' }),
      await send({ url: '/v1/nothing' }),
      await send({ host: 'evil.example' }),
      await send({ url: '/v1/%' }),
      await send({ headers: ['expect: nope'] }),
    ];
    const bad = await h.raw(port, 'GARBAGE\r\n\r\n');
    for (const head of [...replies.map((reply) => reply.head), bad.toLowerCase()]) {
      expect(head).toContain('x-content-type-options: nosniff');
      expect(head).toContain("frame-ancestors 'none'");
      expect(head).toContain('cache-control: no-store');
    }
    expect(SECURITY_HEADERS['content-security-policy']).toContain("default-src 'self'");
  });
});

describe('configuration', () => {
  it('listens on IPv4 loopback only', () => {
    expect(HOST).toBe('127.0.0.1');
    expect(h.app.server.address()).toMatchObject({ address: '127.0.0.1' });
  });

  it('accepts a development UI port only as a whole number in range', () => {
    expect(readConfig({}).devUiPort).toBeUndefined();
    expect(readConfig({ ENTITLEMENTS_DEV_UI_PORT: '5173' }).devUiPort).toBe(5173);
    for (const value of ['', '0', '65536', '05173', '5173 ', 'http://127.0.0.1:5173']) {
      expect(() => readConfig({ ENTITLEMENTS_DEV_UI_PORT: value })).toThrow(ConfigurationError);
    }
  });

  it('knows that a browser leaves port 80 out', () => {
    const guard = createLocalGuard();
    const request = (...rawHeaders: string[]) =>
      ({ socket: { localPort: 80 }, rawHeaders }) as unknown as IncomingMessage;
    expect(guard(request('Host', 'localhost'), true)).toBeNull();
    expect(guard(request('Host', 'localhost:80', 'Origin', 'http://localhost'), true)).toBeNull();
    expect(guard(request('Host', 'localhost:81'), true)).toBe('host');
  });
});
