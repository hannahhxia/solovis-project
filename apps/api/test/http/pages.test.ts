// M4-T01: the built UI is served beside the API and never hides it (O04, D17).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createEvaluationRepository } from '../../src/persistence/evaluation.js';
import { createEvaluationService } from '../../src/services/evaluation.js';
import { demoDatabase } from '../../../../tests/support/policy-db.js';

let demo: ReturnType<typeof demoDatabase>;
let dir: string;
let app: ReturnType<typeof createApp>;
let port: number;

beforeAll(async () => {
  demo = demoDatabase();
  dir = mkdtempSync(path.join(tmpdir(), 'pages-'));
  const root = path.join(dir, 'dist');
  mkdirSync(path.join(root, 'assets'), { recursive: true });
  writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>shell</title>');
  writeFileSync(path.join(root, 'assets', 'app.js'), 'export {};');
  writeFileSync(path.join(dir, 'outside.txt'), 'SECRET-outside');
  writeFileSync(path.join(root, 'stray.map'), 'SECRET-stray');
  app = createApp({
    evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
    webRoot: root,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  port = typeof address === 'object' && address !== null ? address.port : 0;
});

afterAll(async () => {
  await app.close();
  demo.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Sent exactly as written: `fetch` would tidy the path. */
function send(url: string, headers: Record<string, string> = {}, method = 'GET') {
  return new Promise<{ status: number; headers: NodeJS.Dict<string | string[]>; text: string }>(
    (settle, fail) => {
      const sent = request({ host: '127.0.0.1', port, path: url, method, headers }, (response) => {
        let text = '';
        response.on('data', (chunk: Buffer) => (text += chunk.toString()));
        response.on('end', () => {
          settle({ status: response.statusCode ?? 0, headers: response.headers, text });
        });
      });
      sent.on('error', fail);
      sent.end();
    },
  );
}

const PROTECTED = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': expect.stringContaining("default-src 'self'") as string,
};

describe('the built UI', () => {
  it.each(['/', '/plans', '/plans/pro', '/accounts/acct_000001', '/check', '/nowhere'])(
    'answers %s with the page',
    async (url) => {
      const reply = await send(url);
      expect(reply).toMatchObject({ status: 200, headers: PROTECTED });
      expect(reply.headers['content-type']).toContain('text/html');
      expect(reply.text).toContain('<title>shell</title>');
    },
  );

  it('serves its assets with their type, and 404s a missing one', async () => {
    const found = await send('/assets/app.js');
    expect(found).toMatchObject({ status: 200, headers: PROTECTED, text: 'export {};' });
    expect(found.headers['content-type']).toContain('javascript');
    const missing = await send('/assets/none.js');
    expect([missing.status, missing.text.includes('route_not_found')]).toEqual([404, true]);
  });

  it.each([
    '/v1',
    '/v1/',
    '/v1/nope',
    '/v1/plans/pro/nope',
    '/health',
    '/health/nope',
    '/v%31/x',
    '//v1/plans',
    '//health/ready',
    '/./v1/nope',
    '/../v1/nope',
  ])('never answers the API address %s with a page', async (url) => {
    const reply = await send(url);
    expect([reply.status, reply.text.includes('route_not_found')]).toEqual([404, true]);
    expect(reply.text).not.toContain('shell');
  });

  it.each([
    '/assets/../../outside.txt',
    '/assets/..%2f..%2foutside.txt',
    '/assets/%2e%2e/%2e%2e/outside.txt',
    '/assets/..%5c..%5coutside.txt',
    '/../outside.txt',
  ])('serves nothing outside its directory for %s', async (url) => {
    expect((await send(url)).text).not.toContain('SECRET');
  });

  it('serves no other file from the build directory', async () => {
    expect((await send('/stray.map')).text).toContain('<title>shell</title>');
  });

  it('answers an edit method on a page address as an unknown route', async () => {
    const reply = await send('/plans', {}, 'POST');
    expect(reply.status).toBe(404);
    expect(JSON.parse(reply.text)).toMatchObject({
      error: { code: 'route_not_found', details: { outcome: 'not_committed' } },
    });
  });

  it('lets another site link to a page but not reach the API', async () => {
    const crossSite = { 'sec-fetch-site': 'cross-site' };
    expect((await send('/plans', crossSite)).status).toBe(200);
    expect((await send('/v1/nope', crossSite)).status).toBe(403);
    expect((await send('//v1/nope', crossSite)).status).toBe(403);
    const evaluation = '/v1/accounts/acct_000001/entitlements/portfolios.max';
    expect((await send(evaluation, crossSite)).status).toBe(403);
    expect((await send(evaluation)).status).toBe(200);
  });

  it('refuses a foreign Host for pages too', async () => {
    const reply = await send('/plans', { host: `evil.example:${String(port)}` });
    expect([reply.status, reply.text.includes('shell')]).toEqual([403, false]);
  });
});
