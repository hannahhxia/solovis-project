// M4-T01: the development proxy reaches the API past its local safeguards, and
// only from the development UI's own origin (D17, O19).
import { request } from 'node:http';
import { createServer as listenOn } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { createEvaluationRepository } from '../../apps/api/src/persistence/evaluation.js';
import { createEvaluationService } from '../../apps/api/src/services/evaluation.js';
import { createManagementService } from '../../apps/api/src/services/management.js';
import { demoDatabase } from '../support/policy-db.js';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/web');

const freePort = () =>
  new Promise<number>((settle) => {
    const probe = listenOn().listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => {
        settle(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });
  });

let demo: ReturnType<typeof demoDatabase>;
let api: ReturnType<typeof createApp>;
let vite: ViteDevServer;
let uiPort: number;
const saved = { ...process.env };

beforeAll(async () => {
  demo = demoDatabase();
  uiPort = await freePort();
  api = createApp({
    evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
    management: createManagementService({ db: demo.db, actors: [] }),
    devUiPort: uiPort,
  });
  await api.listen({ host: '127.0.0.1', port: 0 });
  const address = api.server.address();
  process.env['ENTITLEMENTS_PORT'] = String(typeof address === 'object' ? address?.port : 0);
  process.env['ENTITLEMENTS_DEV_UI_PORT'] = String(uiPort);
  vite = await createServer({
    root: web,
    configFile: path.join(web, 'vite.config.ts'),
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
  });
  await vite.listen();
}, 60_000);

afterAll(async () => {
  process.env = saved;
  await vite.close();
  await api.close();
  demo.close();
});

/** Through the proxy, with whatever headers a browser would send. */
function through(url: string, headers: Record<string, string> = {}, body?: string) {
  return new Promise<{ status: number; text: string }>((settle, fail) => {
    const sent = request(
      {
        host: '127.0.0.1',
        port: uiPort,
        path: url,
        method: body === undefined ? 'GET' : 'PUT',
        headers: {
          host: `127.0.0.1:${String(uiPort)}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
      },
      (response) => {
        let text = '';
        response.on('data', (chunk: Buffer) => (text += chunk.toString()));
        response.on('end', () => {
          settle({ status: response.statusCode ?? 0, text });
        });
      },
    );
    sent.on('error', fail);
    sent.end(body);
  });
}

const EVALUATION = '/v1/accounts/acct_000001/entitlements/portfolios.max';
const PLAN = '/v1/plans/pro/grants/portfolios.max';
const EDIT = '{"value":1,"expectedRevision":0}';

describe('the development proxy', () => {
  it('listens on IPv4 loopback only', () => {
    expect(vite.httpServer?.address()).toMatchObject({ address: '127.0.0.1', port: uiPort });
  });

  it('carries reads and edits from the development UI’s own origin', async () => {
    for (const name of ['127.0.0.1', 'localhost']) {
      const origin = `http://${name}:${String(uiPort)}`;
      const host = `${name}:${String(uiPort)}`;
      expect((await through(EVALUATION, { origin, host })).status).toBe(200);
    }
    const origin = `http://127.0.0.1:${String(uiPort)}`;
    expect((await through(PLAN, { origin }, EDIT)).status).toBe(200);
  });

  it('lets the API refuse another origin', async () => {
    const reply = await through(PLAN, { origin: 'https://evil.example' }, EDIT);
    expect([reply.status, reply.text.includes('"forbidden"')]).toEqual([403, true]);
  });

  it('itself refuses a foreign Host, which the API would never see', async () => {
    const reply = await through(EVALUATION, { host: `evil.example:${String(uiPort)}` });
    expect([reply.status, reply.text.includes('portfolios')]).toEqual([403, false]);
  });
});
