// M3-T04: liveness and readiness (O21), and what shutdown and damage do to them.
import { once } from 'node:events';
import { closeSync, openSync, writeSync } from 'node:fs';
import { connect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/persistence/connection.js';
import { operationsHarness, type HarnessOptions } from './operations-support.js';

let h: ReturnType<typeof operationsHarness>;
const start = (options?: HarnessOptions) => (h = operationsHarness(options));
afterEach(async () => {
  await h.shutdown();
});

const EVALUATION = '/v1/accounts/acct_000001/entitlements/portfolios.max';
const unavailable = {
  status: 503,
  body: {
    error: { code: 'storage_unavailable', message: 'Policy storage is unavailable', details: {} },
  },
};

/** Overwrites the first page of a table, as a failing disk might. */
const damage =
  (table: string): NonNullable<HarnessOptions['damage']> =>
  ({ db, file }) => {
    const root = db.prepare('SELECT rootpage FROM sqlite_schema WHERE name = ?').pluck().get(table);
    const size = Number(db.pragma('page_size', { simple: true }));
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    const handle = openSync(file, 'r+');
    writeSync(handle, Buffer.alloc(size, 0xff), 0, size, (Number(root) - 1) * size);
    closeSync(handle);
  };

describe('health', () => {
  it('answers live and ready, and logs neither', async () => {
    start();
    expect(await h.get('/health/live')).toEqual({ status: 200, body: { status: 'ok' } });
    expect(await h.get('/health/ready')).toEqual({ status: 200, body: { status: 'ready' } });
    expect(h.log()).toBe('');
    const headers = (await h.app.inject('/health/ready')).headers;
    expect(headers['cache-control']).toBe('no-store');
  });

  it('accepts no query and no edit', async () => {
    start();
    for (const path of ['/health/live', '/health/ready']) {
      expect((await h.get(`${path}?x=1`)).status).toBe(400);
      expect((await h.app.inject({ method: 'POST', url: path })).statusCode).toBe(404);
    }
  });

  it('reads the database each time, and recovers without a restart', async () => {
    start();
    const other = openDatabase(h.file);
    const seed = other.prepare('SELECT * FROM seed_metadata').get() as Record<string, unknown>;
    other.exec('DELETE FROM seed_metadata');
    expect(await h.get('/health/ready')).toEqual(unavailable);
    expect((await h.get('/health/live')).status).toBe(200);
    other
      .prepare(
        `INSERT INTO seed_metadata (${Object.keys(seed).join()})
         VALUES (${Object.keys(seed)
           .map((key) => `@${key}`)
           .join()})`,
      )
      .run(seed);
    other.close();
    expect((await h.get('/health/ready')).status).toBe(200);
  });

  it('is not ready once shutdown has begun', async () => {
    start();
    const port = await h.listen();
    const socket = connect(port, '127.0.0.1');
    let answer = '';
    socket.on('data', (chunk: Buffer) => (answer += chunk.toString()));
    socket.write('GET /health/ready HTTP/1.1\r\nhost: x\r\n');
    await new Promise((settle) => setTimeout(settle, 50));
    const closed = h.app.close();
    await new Promise((settle) => setTimeout(settle, 50));
    socket.write('\r\n');
    await once(socket, 'close');
    await closed;
    expect(answer).toMatch(/^HTTP\/1\.1 503 /);
    expect(answer).toContain('storage_unavailable');
  });
});

describe('a damaged database', () => {
  it('fails closed, then stops serving from that connection until restart', async () => {
    start({ damage: damage('plan_grants') });
    expect((await h.get('/health/ready')).status).toBe(200);

    const first = await h.get(EVALUATION);
    expect(first).toMatchObject({ status: 500, body: { error: { code: 'internal_error' } } });
    expect(first.body).not.toHaveProperty('allowed');

    // Undamaged tables are refused too.
    expect(await h.get('/v1/plans')).toEqual(unavailable);
    expect(await h.get(EVALUATION)).toEqual(unavailable);
    expect(await h.get('/health/ready')).toEqual(unavailable);
    expect((await h.get('/health/live')).status).toBe(200);
    expect(h.db.open).toBe(false);

    const categories = h.lines().map((line) => line['category']);
    expect(categories).toContain('SQLITE_CORRUPT');
    expect(categories).toContain('ConnectionUnusableError');
  });

  it('does the same when an edit finds the damage, and says nothing was saved', async () => {
    start({ damage: damage('plan_grants') });
    const response = await h.app.inject({
      method: 'PUT',
      url: '/v1/plans/pro/grants/portfolios.max',
      headers: { 'content-type': 'application/json' },
      payload: { value: 1, expectedRevision: 0 },
    });
    expect([response.statusCode, response.json()]).toMatchObject([
      500,
      { error: { code: 'internal_error', details: { outcome: 'not_committed' } } },
    ]);
    expect(await h.get('/health/ready')).toEqual(unavailable);
  });
});

describe('a rollback that cannot be done', () => {
  it('reports unknown and takes the process out of service', async () => {
    const boom = () => {
      throw new Error('boom');
    };
    start({ hooks: { afterPolicy: boom, beforeRollback: boom } });
    const response = await h.app.inject({
      method: 'PUT',
      url: '/v1/plans/pro/grants/portfolios.max',
      headers: { 'content-type': 'application/json' },
      payload: { value: 1, expectedRevision: 0 },
    });
    expect(response.json()).toMatchObject({
      error: { code: 'internal_error', details: { outcome: 'unknown' } },
    });
    expect(await h.get('/health/ready')).toEqual(unavailable);
    expect(await h.get(EVALUATION)).toEqual(unavailable);
  });
});
