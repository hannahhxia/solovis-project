// M3-T04: what reaches the log (O21): enough to diagnose, nothing that was sent.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { operationsHarness } from './operations-support.js';

let h: ReturnType<typeof operationsHarness>;
let failing: boolean;
beforeEach(() => {
  failing = false;
  h = operationsHarness({
    hooks: {
      afterPolicy: () => {
        if (failing) throw new Error('SECRET-thrown');
      },
    },
  });
});
afterEach(async () => {
  await h.shutdown();
});

const PLAN = '/v1/plans/pro/grants/portfolios.max';

const put = (payload: object | string, url = PLAN, headers: Record<string, string> = {}) =>
  h.app.inject({
    method: 'PUT',
    url,
    headers: {
      'content-type': 'application/json',
      'x-acting-as': 'demo-admin-1',
      // Request IDs are the server's own.
      'request-id': 'SECRET-id',
      'x-request-id': 'SECRET-id',
      authorization: 'Bearer SECRET-token',
      ...headers,
    },
    payload,
  });

const body = { value: 987654, expectedRevision: 0, reason: 'SECRET-reason' };

describe('the log', () => {
  it('records each edit and failure by route, status, code and outcome', async () => {
    await put(body);
    await put({ ...body, expectedRevision: 1 });
    await put(body);
    failing = true;
    await put({ ...body, value: 123456, expectedRevision: 1 });

    const route = '/v1/plans/:planId/grants/:capabilityKey';
    const lines = h.lines();
    expect(lines).toMatchObject([
      { msg: 'edit', route, method: 'PUT', status: 200, outcome: 'committed' },
      { msg: 'edit', route, method: 'PUT', status: 200, outcome: 'no_op' },
      {
        msg: 'request failed',
        route,
        method: 'PUT',
        status: 409,
        code: 'revision_conflict',
        outcome: 'not_committed',
      },
      { msg: 'internal_error', route, category: 'Error', outcome: 'not_committed' },
      { msg: 'request failed', route, status: 500, code: 'internal_error' },
    ]);
    for (const line of lines) {
      expect(line['reqId']).toMatch(/^req-/);
      if (line['msg'] !== 'internal_error') expect(line['ms']).toBeTypeOf('number');
    }
    expect(h.log()).not.toMatch(/SECRET|demo-admin|987654|123456/);
  });

  it('logs successful management reads without their parameters or search text', async () => {
    expect((await h.app.inject('/v1/accounts?search=SECRET-name')).statusCode).toBe(200);
    expect(h.lines()).toMatchObject([
      {
        msg: 'management read',
        route: '/v1/accounts',
        method: 'GET',
        status: 200,
      },
    ]);
    expect(h.lines()[0]?.['reqId']).toMatch(/^req-/);
    expect(h.lines()[0]?.['ms']).toBeTypeOf('number');
    expect(h.log()).not.toContain('SECRET');
  });

  it.each([
    ['/v1/capabilities', '/v1/capabilities'],
    ['/v1/plans', '/v1/plans'],
    ['/v1/plans/pro', '/v1/plans/:planId'],
    ['/v1/accounts', '/v1/accounts'],
    ['/v1/accounts/acct_000001', '/v1/accounts/:accountId'],
    ['/v1/history', '/v1/history'],
    ['/v1/actors', '/v1/actors'],
  ])('logs one line for %s, by its route', async (url, route) => {
    expect((await h.app.inject(url)).statusCode).toBe(200);
    expect(h.lines()).toMatchObject([{ msg: 'management read', route, status: 200 }]);
  });

  it('never quotes a URL, query or body it refuses', async () => {
    await put('{"value": SECRET', `${PLAN}?q=SECRET-query`);
    await put(body, '/v1/plans/SECRET-plan/grants/portfolios.max');
    await put(body, '/v1/SECRET-path');
    await put(body, `${PLAN}/%SECRET`);
    await put(body, PLAN, { 'x-acting-as': 'SECRET-actor' });
    await h.app.inject('/v1/accounts?search=SECRET-name&nope=1');
    const lines = h.lines();
    expect(lines.length).toBeGreaterThanOrEqual(6);
    expect(h.log()).not.toContain('SECRET');
    expect(h.log()).not.toContain('portfolios.max/');
  });

  it('records rejections made before routing, without their bytes', async () => {
    const port = await h.listen();
    await h.raw(port, 'SECRET GARBAGE\r\n\r\n');
    await h.raw(port, 'GET / HTTP/1.1\r\nhost: x\r\nexpect: SECRET\r\n\r\n');
    await h.raw(port, `GET / HTTP/1.1\r\nhost: x\r\nx: ${'SECRET'.repeat(4_000)}\r\n\r\n`);
    const rejections = h.lines().filter((line) => line['msg'] === 'request rejected');
    // No other field: an error object would carry the raw bytes.
    for (const line of rejections) {
      expect(Object.keys(line).sort()).toEqual([
        'category',
        'hostname',
        'level',
        'msg',
        'pid',
        'status',
        'time',
      ]);
    }
    expect(rejections).toMatchObject([
      { status: 400, category: 'HPE_INVALID_METHOD' },
      { status: 417, category: 'unsupported_expectation' },
      { status: 431, category: 'HPE_HEADER_OVERFLOW' },
    ]);
    expect(h.log()).not.toContain('SECRET');
  });
});
