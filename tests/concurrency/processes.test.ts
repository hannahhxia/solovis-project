// M5-T01: competing writers in separate server processes on one database (D6, D18 O26).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  ACCOUNT,
  OTHER_PLAN_ENTRY,
  OVERRIDE_ENTRY,
  PLAN_ENTRY,
  cluster,
  planToken,
  type Cluster,
  type Reply,
  type Server,
} from '../failure/support.ts';

const ROUNDS = 25;
let db: Cluster;
let a: Server;
let b: Server;

beforeAll(async () => {
  db = cluster();
  [a, b] = await Promise.all([db.server(), db.server()]);
});
afterEach(() => {
  db.assertConsistent();
});
afterAll(async () => {
  await db.dispose();
});

/** A loser either saw the winner, or could not get the lock and wrote nothing. */
function expectLoser(reply: Reply, conflict: 'revision_conflict' | 'already_exists') {
  expect([
    [409, conflict, 'not_committed'],
    [503, 'storage_unavailable', 'not_committed'],
  ]).toContainEqual([reply.status, reply.body.error?.code, reply.body.error?.details.outcome]);
}

const evaluate = `/v1/accounts/${ACCOUNT}/entitlements/portfolios.max`;

async function expectPlanCommit(server: Server, url: string, revision: number, value: number) {
  const [, , , plan, , capability] = url.split('/');
  expect(db.history().find((row) => row.id === revision)).toMatchObject({
    subject: `plan ${plan ?? ''} ${capability ?? ''}`,
    operation: 'update',
    after: JSON.stringify({ value }),
  });
  const detail = await server.get(`/v1/plans/${plan ?? ''}`);
  expect(detail.status).toBe(200);
  const { grants } = detail.body as {
    grants?: { capabilityKey: string; value: unknown; revision: number }[];
  };
  expect(grants?.find((grant) => grant.capabilityKey === capability)).toEqual({
    capabilityKey: capability,
    value,
    revision,
  });
}

describe('two server processes on one database', () => {
  it('are separate processes', () => {
    expect(new Set([a.pid, b.pid, process.pid]).size).toBe(3);
  });

  it('commit exactly one of two simultaneous updates with the same token', async () => {
    let token = await planToken(a);
    for (let round = 0; round < ROUNDS; round += 1) {
      const before = db.history().length;
      const replies = await Promise.all([
        a.put(PLAN_ENTRY, { value: 100 + round, expectedRevision: token }),
        b.put(PLAN_ENTRY, { value: 200 + round, expectedRevision: token }),
      ]);
      const winners = replies.flatMap((reply, index) =>
        reply.status === 200 ? [{ reply, index }] : [],
      );
      expect(winners).toHaveLength(1);
      for (const reply of replies.filter((r) => r.status !== 200)) {
        expectLoser(reply, 'revision_conflict');
      }
      expect(db.history()).toHaveLength(before + 1);
      const winner = winners[0];
      const value = (winner?.index === 0 ? 100 : 200) + round;
      token = winner?.reply.body.entry?.revision ?? -1;
      expect(winner?.reply.body.entry).toMatchObject({ value, revision: token });
      await expectPlanCommit(winner?.index === 0 ? b : a, PLAN_ENTRY, token, value);
    }
  });

  it('commit exactly one of two simultaneous creations of one entry', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const create = { effect: 'grant', value: round, expectedRevision: null };
      const before = db.history().length;
      const replies = await Promise.all([
        a.put(OVERRIDE_ENTRY, create),
        b.put(OVERRIDE_ENTRY, create),
      ]);
      const winners = replies.filter((reply) => reply.status === 201);
      expect(winners).toHaveLength(1);
      for (const reply of replies.filter((r) => r.status !== 201)) {
        expectLoser(reply, 'already_exists');
      }
      expect(db.history()).toHaveLength(before + 1);
      const removed = await a.remove(OVERRIDE_ENTRY, winners[0]?.body.entry?.revision ?? -1);
      expect(removed.status).toBe(200);
    }
  });

  it('commit both edits of unrelated entries, never calling one a conflict', async () => {
    let [left, right] = [await planToken(a), await planToken(a, OTHER_PLAN_ENTRY)];
    /** A lock may be refused (25 ms busy timeout), so try again; nothing else may be. */
    const commit = async (server: Server, url: string, value: number, token: number) => {
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const reply = await server.put(url, { value, expectedRevision: token });
        if (reply.status === 200) {
          expect(reply.body.entry).toMatchObject({ value });
          return reply.body.entry?.revision ?? -1;
        }
        expect([reply.status, reply.body.error?.code, reply.body.error?.details.outcome]).toEqual([
          503,
          'storage_unavailable',
          'not_committed',
        ]);
      }
      throw new Error(`no commit of ${url}`);
    };
    for (let round = 0; round < ROUNDS; round += 1) {
      const before = db.history().length;
      [left, right] = await Promise.all([
        commit(a, PLAN_ENTRY, 300 + round, left),
        commit(b, OTHER_PLAN_ENTRY, 400 + round, right),
      ]);
      expect(db.history()).toHaveLength(before + 2);
      await Promise.all([
        expectPlanCommit(b, PLAN_ENTRY, left, 300 + round),
        expectPlanCommit(a, OTHER_PLAN_ENTRY, right, 400 + round),
      ]);
    }
  });

  it('refuse a stale update, a stale no-op and a token from before a removal', async () => {
    const created = await a.put(OVERRIDE_ENTRY, {
      effect: 'grant',
      value: 1,
      expectedRevision: null,
    });
    const first = created.body.entry?.revision ?? -1;
    const changed = await b.put(OVERRIDE_ENTRY, {
      effect: 'grant',
      value: 2,
      expectedRevision: first,
    });
    const second = changed.body.entry?.revision ?? -1;
    const history = db.history().length;

    // Ordered: sent after the change it did not see was acknowledged.
    const stale = await a.put(OVERRIDE_ENTRY, { effect: 'revoke', expectedRevision: first });
    expect([stale.status, stale.body.error?.code]).toEqual([409, 'revision_conflict']);
    expect(stale.body.error?.details.currentEntry).toMatchObject({ value: 2, revision: second });
    const noop = await a.put(OVERRIDE_ENTRY, {
      effect: 'grant',
      value: 2,
      expectedRevision: first,
    });
    expect(noop.status).toBe(409);
    const same = await a.put(OVERRIDE_ENTRY, {
      effect: 'grant',
      value: 2,
      expectedRevision: second,
    });
    expect([same.status, same.body.changed]).toEqual([200, false]);
    expect(db.history()).toHaveLength(history);

    // Removed, then created again: the old token stays refused.
    expect((await b.remove(OVERRIDE_ENTRY, second)).status).toBe(200);
    expect((await a.remove(OVERRIDE_ENTRY, second)).status).toBe(409);
    const again = await a.put(OVERRIDE_ENTRY, {
      effect: 'grant',
      value: 2,
      expectedRevision: null,
    });
    expect(again.status).toBe(201);
    expect(again.body.entry?.revision).toBeGreaterThan(second);
    expect((await b.remove(OVERRIDE_ENTRY, second)).status).toBe(409);
    expect((await b.remove(OVERRIDE_ENTRY, again.body.entry?.revision ?? -1)).status).toBe(200);
  });

  it('show a change to the other process as soon as it is acknowledged', async () => {
    const planEntry = '/v1/plans/pro/grants/portfolios.max';
    let plan = await planToken(a, planEntry);
    for (let round = 0; round < 5; round += 1) {
      const changed = await a.put(planEntry, { value: 500 + round, expectedRevision: plan });
      plan = changed.body.entry?.revision ?? -1;
      const seen = await b.get(evaluate);
      expect([seen.body.value, seen.body.policyRevision]).toEqual([500 + round, plan]);

      const override = await b.put(OVERRIDE_ENTRY, {
        effect: 'revoke',
        expectedRevision: null,
      });
      expect((await a.get(evaluate)).body.allowed).toBe(false);
      const removed = await b.remove(OVERRIDE_ENTRY, override.body.entry?.revision ?? -1);
      const after = await a.get(evaluate);
      expect([after.body.value, after.body.policyRevision]).toEqual([
        500 + round,
        removed.body.policyRevision,
      ]);
    }
  });
});
