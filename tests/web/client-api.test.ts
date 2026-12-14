// M4-T02: the browser client against the real API, so that the two agree on
// what a saved, refused and conflicting edit look like (D14, O16).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { send, type Edit } from '../../apps/web/src/api/client.ts';
import { createApp } from '../../apps/api/src/app.js';
import { createEvaluationRepository } from '../../apps/api/src/persistence/evaluation.js';
import { createEvaluationService } from '../../apps/api/src/services/evaluation.js';
import { createManagementService } from '../../apps/api/src/services/management.js';
import { demoDatabase } from '../support/policy-db.js';

let demo: ReturnType<typeof demoDatabase>;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  demo = demoDatabase();
  app = createApp({
    evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
    management: createManagementService({ db: demo.db, actors: ['demo-admin-1'] }),
  });
  const base = await app.listen({ host: '127.0.0.1', port: 0 });
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', (url: string, init?: Parameters<typeof real>[1]) =>
    real(`${base}${url}`, init),
  );
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await app.close();
  demo.close();
});

const URL = '/v1/accounts/acct_000001/overrides/portfolios.max';

function edit(method: 'PUT' | 'POST', body: object): Edit {
  const url = method === 'POST' ? `${URL}/remove` : URL;
  return { subject: 'account', capabilityKey: 'portfolios.max', method, url, body, actor: null };
}

const override = (value: number, expectedRevision: number | null) =>
  edit('PUT', { effect: 'grant', value, expectedRevision });

describe('against the real API', () => {
  it('reads each outcome as what it was', async () => {
    const created = await send(override(4, null));
    expect(created).toMatchObject({ kind: 'saved', changed: true, entry: { value: 4 } });
    const first = created.kind === 'saved' ? created.entry?.revision : undefined;

    expect(await send(override(4, null))).toMatchObject({ kind: 'conflict' });

    const updated = await send(override(5, first ?? -1));
    expect(updated).toMatchObject({ kind: 'saved', changed: true, entry: { value: 5 } });
    const second = updated.kind === 'saved' ? updated.entry?.revision : undefined;

    expect(await send(override(5, second ?? -1))).toMatchObject({ kind: 'saved', changed: false });
    expect(await send(edit('POST', { expectedRevision: first }))).toMatchObject({
      kind: 'conflict',
      current: { value: 5 },
    });
    expect(await send(override(-1, second ?? -1))).toMatchObject({
      kind: 'rejected',
      code: 'validation_failed',
    });
    expect(await send(edit('POST', { expectedRevision: second }))).toMatchObject({
      kind: 'saved',
      entry: null,
    });
  });
});
