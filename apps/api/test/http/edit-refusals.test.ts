// M3-T03: an edit refused before its handler runs still says it was not
// committed. Where the refused bytes are not known to be an edit, or may follow
// one that ran, nothing is claimed.
import { connect } from 'node:net';
import { once } from 'node:events';
import {
  OverrideMutationErrorResponse,
  PlanGrantMutationErrorResponse,
  ReadErrorResponse,
} from '@solovis/shared';
import { Compile } from 'typebox/compile';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { demoDatabase, policyState } from '../../../../tests/support/policy-db.js';
import { createApp } from '../../src/app.js';
import { createEvaluationRepository } from '../../src/persistence/evaluation.js';
import { createReadRepository } from '../../src/persistence/reads.js';
import { createEvaluationService } from '../../src/services/evaluation.js';
import { createManagementService } from '../../src/services/management.js';
import { createReadService } from '../../src/services/reads.js';

const planError = Compile(PlanGrantMutationErrorResponse);
const overrideError = Compile(OverrideMutationErrorResponse);
const readError = Compile(ReadErrorResponse);

let demo: ReturnType<typeof demoDatabase>;
let app: ReturnType<typeof createApp>;
let port: number;

beforeEach(async () => {
  demo = demoDatabase();
  app = createApp({
    evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
    management: createManagementService({ db: demo.db, actors: [] }),
    receiveTimeoutMs: 300,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  port = typeof address === 'object' && address !== null ? address.port : 0;
});
afterEach(async () => {
  await app.close();
  demo.close();
});

const PLAN = '/v1/plans/pro/grants/portfolios.max';
const OVERRIDE = '/v1/accounts/acct_000001/overrides/portfolios.max';

const head = (method: string, url: string, ...headers: string[]) =>
  [
    `${method} ${url} HTTP/1.1`,
    `host: 127.0.0.1:${String(port)}`,
    'content-type: application/json',
    ...headers,
    '',
    '',
  ].join('\r\n');

/** Sends bytes, waits for the server to close, and returns the parsed last body. */
async function send(bytes: string) {
  const socket = connect(port, '127.0.0.1');
  let answer = '';
  socket.on('data', (chunk: Buffer) => (answer += chunk.toString()));
  socket.on('error', () => undefined);
  socket.write(bytes);
  await once(socket, 'close');
  const status = Number(/HTTP\/1\.1 (\d{3})/.exec(answer)?.[1]);
  // Some replies are chunked, so take the envelope itself.
  const envelope = answer.slice(answer.lastIndexOf('{"error"'), answer.lastIndexOf('}') + 1);
  const body = JSON.parse(envelope) as {
    error: { code: string; details: { outcome?: string } };
  };
  return { status, body, answer };
}

const cases: [string, (method: string, url: string) => string, number, string][] = [
  [
    'a body that never finishes',
    (m, u) => `${head(m, u, 'content-length: 40')}{`,
    408,
    'request_timeout',
  ],
  [
    'a badly framed body',
    (m, u) => `${head(m, u, 'transfer-encoding: chunked')}zz\r\n`,
    400,
    'validation_failed',
  ],
  [
    'an unsupported Expect',
    (m, u) => head(m, u, 'content-length: 0', 'expect: nope'),
    417,
    'validation_failed',
  ],
  [
    'an unreadable URL',
    (m, u) => head(m, `${u}/%`, 'content-length: 0', 'connection: close'),
    400,
    'validation_failed',
  ],
];

const edits: [string, string, typeof planError | typeof overrideError][] = [
  ['PUT', PLAN, planError],
  ['PUT', OVERRIDE, overrideError],
  ['POST', `${PLAN}/remove`, planError],
  ['POST', `${OVERRIDE}/remove`, overrideError],
];

describe.each(cases)('%s', (_name, bytes, status, code) => {
  it.each(edits)('on %s %s says not_committed', async (method, url, contract) => {
    const before = policyState(demo.db);
    const reply = await send(bytes(method, url));
    expect([reply.status, reply.body.error.code, reply.body.error.details.outcome]).toEqual([
      status,
      code,
      'not_committed',
    ]);
    expect([...contract.Errors(reply.body)]).toEqual([]);
    expect(policyState(demo.db)).toStrictEqual(before);
  });
});

// A GET is answered without waiting for its body, so only these two apply.
describe.each(cases.slice(2))('%s on a read', (_name, bytes, status) => {
  it('says nothing about an outcome', async () => {
    const reply = await send(bytes('GET', '/v1/accounts/acct_000001/entitlements/portfolios.max'));
    expect(reply.status).toBe(status);
    expect([...readError.Errors(reply.body)]).toEqual([]);
  });
});

describe('bytes whose method is not known', () => {
  it('claims nothing for stray bytes after an edit that was answered', async () => {
    const body = '{"value":26,"expectedRevision":0}';
    const socket = connect(port, '127.0.0.1');
    let answer = '';
    socket.on('data', (chunk: Buffer) => (answer += chunk.toString()));
    socket.write(`${head('PUT', PLAN, `content-length: ${String(body.length)}`)}${body}`);
    while (!answer.includes('"policyRevision":1')) await once(socket, 'data');
    socket.write('GARBAGE\r\n\r\n');
    await once(socket, 'close');
    const last = answer.slice(answer.lastIndexOf('\r\n\r\n') + 4);
    expect(JSON.parse(last)).toMatchObject({ error: { code: 'validation_failed' } });
    expect(last).not.toContain('outcome');
  });

  it('claims nothing when the first bytes cannot be read', async () => {
    const reply = await send('GARBAGE\r\n\r\n');
    expect(reply.body.error.details).not.toHaveProperty('outcome');
  });
});

describe('request targets no client should send', () => {
  const close = 'connection: close';

  it.each([
    ['', 400, 'validation_failed'],
    ['{}', 404, 'route_not_found'],
  ])('says not_committed for an edit to a non-route with body %j', async (body, status, code) => {
    const length = `content-length: ${String(body.length)}`;
    const reply = await send(`${head('POST', `${PLAN}/remove/`, length, close)}${body}`);
    expect([reply.status, reply.body.error.code, reply.body.error.details.outcome]).toEqual([
      status,
      code,
      'not_committed',
    ]);
    expect([...planError.Errors(reply.body)]).toEqual([]);
  });

  it('checks the encoding of a query introduced by #, as the parser reads it', async () => {
    await app.close();
    app = createApp({
      evaluation: createEvaluationService(createEvaluationRepository(demo.db)),
      reads: createReadService({ catalog: createReadRepository(demo.db), actors: [] }),
    });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    port = typeof address === 'object' && address !== null ? address.port : 0;
    const reply = await send(head('GET', '/v1/accounts#search=%zz', close));
    expect([reply.status, reply.body.error.code]).toEqual([400, 'validation_failed']);
  });
});
