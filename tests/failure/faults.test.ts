// M5-T01: faults inside, and around, one write transaction (D16, O16, O17).
// Every fault is armed for one firing and shown to have been reached.
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ACCOUNT,
  OVERRIDE_ENTRY,
  PLAN_ENTRY,
  cluster,
  planToken,
  type Cluster,
  type Reply,
  type Server,
} from './support.ts';

let db: Cluster;
let a: Server;
let b: Server;
let token: number;

beforeEach(async () => {
  db = cluster();
  [a, b] = await Promise.all([db.server(), db.server()]);
  token = await planToken(a);
});
afterEach(async () => {
  try {
    db.assertConsistent();
  } finally {
    await db.dispose();
  }
});

const evaluate = `/v1/accounts/${ACCOUNT}/entitlements/users.max`;
const edit = (server: Server, value: number) =>
  server.put(PLAN_ENTRY, { value, expectedRevision: token });
const refusal = (reply: Reply) => [
  reply.status,
  reply.body.error?.code,
  reply.body.error?.details.outcome,
];

describe('a held write lock', () => {
  it('refuses another process as not committed, and hides the unfinished change', async () => {
    const before = (await b.get(evaluate)).body;
    await a.arm('afterPolicy', 'pause');
    const first = edit(a, 61);
    await a.reached('afterPolicy');

    expect(refusal(await edit(b, 62))).toEqual([503, 'storage_unavailable', 'not_committed']);
    // Readers are not blocked, and see neither the row nor its history.
    expect((await b.get(evaluate)).body).toEqual(before);
    expect(db.history()).toHaveLength(0);

    a.release('afterPolicy');
    expect((await first).status).toBe(200);
    expect(refusal(await edit(b, 62))).toEqual([409, 'revision_conflict', 'not_committed']);
    expect(db.history()).toHaveLength(1);
  });

  it('refuses an edit while another program holds the database', async () => {
    const holder = new Database(db.databasePath);
    holder.exec('BEGIN IMMEDIATE');
    try {
      expect(refusal(await edit(a, 61))).toEqual([503, 'storage_unavailable', 'not_committed']);
      expect((await a.get(evaluate)).status).toBe(200);
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }
    expect((await edit(a, 61)).status).toBe(200);
  });
});

describe('a failure before the commit', () => {
  it.each(['afterHistory', 'afterPolicy', 'beforeCommit'] as const)(
    'at %s leaves neither policy nor history',
    async (point) => {
      await a.arm(point, 'throw');
      expect(refusal(await edit(a, 61))).toEqual([500, 'internal_error', 'not_committed']);
      await a.reached(point);
      expect(db.history()).toHaveLength(0);
      expect(await planToken(b)).toBe(token);
      expect((await edit(a, 61)).status).toBe(200);
      expect(a.output()).toContain('"outcome":"not_committed"');
    },
  );

  it('by the process dying leaves nothing, and frees the lock', async () => {
    await a.arm('beforeCommit', 'die');
    await expect(edit(a, 61)).rejects.toThrow();
    await a.reached('beforeCommit');
    expect(db.history()).toHaveLength(0);
    expect((await edit(b, 62)).status).toBe(200);
  });
});

describe('an outcome the client cannot know', () => {
  it('is reported unknown when the acknowledgement fails after the commit', async () => {
    await a.arm('afterCommit', 'throw');
    expect(refusal(await edit(a, 61))).toEqual([500, 'internal_error', 'unknown']);
    await a.reached('afterCommit');
    // Reconciled from another process: it did commit, once.
    expect(db.history()).toHaveLength(1);
    expect((await b.get(evaluate)).body.value).toBe(61);
    expect(refusal(await edit(b, 61))).toEqual([409, 'revision_conflict', 'not_committed']);
  });

  it('is a lost connection when the process dies after the commit', async () => {
    await a.arm('afterCommit', 'die');
    await expect(edit(a, 61)).rejects.toThrow();
    await a.reached('afterCommit');
    expect(db.history()).toHaveLength(1);
    expect((await b.get(evaluate)).body.value).toBe(61);
  });

  it('retires a connection that cannot be rolled back, and never answers "denied"', async () => {
    await a.arm('afterHistory', 'throw');
    await a.arm('beforeRollback', 'throw');
    const failed = await edit(a, 61);
    expect(failed.body.error?.details.outcome).toBe('unknown');
    await a.reached('beforeRollback');

    const read = await a.get(evaluate);
    expect([read.status, read.body.error?.code, read.body.allowed]).toEqual([
      503,
      'storage_unavailable',
      undefined,
    ]);
    // The other process is unaffected, and nothing partial was left.
    expect((await b.get(evaluate)).status).toBe(200);
    expect(db.history()).toHaveLength(0);
    expect((await edit(b, 62)).status).toBe(200);
  });
});

describe('the override side of a failed write', () => {
  it('leaves no row behind when a creation fails', async () => {
    await a.arm('afterPolicy', 'throw');
    const create = { effect: 'grant', value: 3, expectedRevision: null };
    expect((await a.put(OVERRIDE_ENTRY, create)).status).toBe(500);
    await a.reached('afterPolicy');
    expect((await b.put(OVERRIDE_ENTRY, create)).status).toBe(201);
  });
});

describe('one edit seen from both sides while it is in flight', () => {
  const capability = `/v1/accounts/${ACCOUNT}/entitlements/portfolios.max`;

  it.each([
    ['a plan grant', '/v1/plans/pro/grants/portfolios.max', { value: 61 }, 61],
    ['an override', OVERRIDE_ENTRY, { effect: 'revoke' }, null],
  ] as const)('%s', async (_name, url, change, value) => {
    const before = (await b.get(capability)).body;
    const expectedRevision = url === OVERRIDE_ENTRY ? null : await planToken(a, url);
    await a.arm('afterPolicy', 'pause');
    await a.arm('afterCommit', 'pause');
    let answered = false;
    const pending = a.put(url, { ...change, expectedRevision }).then((reply) => {
      answered = true;
      return reply;
    });

    await a.reached('afterPolicy');
    expect((await b.get(capability)).body).toEqual(before);
    a.release('afterPolicy');

    await a.reached('afterCommit');
    const during = (await b.get(capability)).body;
    expect(answered).toBe(false);
    a.release('afterCommit');

    const reply = await pending;
    expect([during.value, during.policyRevision]).toEqual([value, reply.body.policyRevision]);
    expect(during.policyRevision).toBeGreaterThan(before.policyRevision ?? -1);
  });
});
