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
      const winners = replies.filter((reply) => reply.status === 200);
      expect(winners).toHaveLength(1);
      for (const reply of replies.filter((r) => r.status !== 200)) {
        expectLoser(reply, 'revision_conflict');
      }
      expect(db.history()).toHaveLength(before + 1);
      token = winners[0]?.body.entry?.revision ?? -1;
      expect(await planToken(b)).toBe(token);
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

  it('never call edits of unrelated entries a conflict', async () => {
    let [left, right] = [await planToken(a), await planToken(a, OTHER_PLAN_ENTRY)];
    for (let round = 0; round < ROUNDS; round += 1) {
      const before = db.history().length;
      const [one, two] = await Promise.all([
        a.put(PLAN_ENTRY, { value: 300 + round, expectedRevision: left }),
        b.put(OTHER_PLAN_ENTRY, { value: 400 + round, expectedRevision: right }),
      ]);
      // A lock may be refused (25 ms busy timeout); a logical conflict may not.
      for (const reply of [one, two]) expect([200, 503]).toContain(reply.status);
      expect(db.history()).toHaveLength(before + [one, two].filter((r) => r.status === 200).length);
      left = one.body.entry?.revision ?? left;
      right = two.body.entry?.revision ?? right;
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
