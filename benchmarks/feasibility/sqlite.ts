/**
 * SQLite risk probes (M2-T05): COMMIT duration, lock contention against the
 * running server, one timed checkpoint and the evaluation query with a long
 * history. Disposable databases; production connection settings except where
 * stated. After `npm run build`:
 *
 *   node --conditions=source --import ./tests/support/ts-resolve.mjs benchmarks/feasibility/sqlite.ts
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../../apps/api/src/persistence/connection.js';
import {
  EVALUATION_QUERY,
  createEvaluationRepository,
} from '../../apps/api/src/persistence/evaluation.js';
import { createManagementService } from '../../apps/api/src/services/management.js';
import { launch } from '../../tests/support/launcher.ts';

const EDITS = 300;
const READS = 50_000;
const HISTORY_ROWS = 10_000;
const HOLDS_MS = [5, 20, 50, 100];
const TRIALS = 20;

const now = () => process.hrtime.bigint();
const ms = (from: bigint) => Number(now() - from) / 1e6;
function percentiles(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) =>
    Math.round((sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0) * 1000) / 1000;
  return { count: sorted.length, p50: at(50), p95: at(95), p99: at(99), max: at(100) };
}

const server = await launch({ profile: 'acceptance' });
try {
  const report: Record<string, unknown> = {};

  // Lock contention, against the running server.
  const contention = [];
  let revision: number | null = null;
  const url = `${server.baseUrl}/v1/accounts/acct_000001/overrides/`;
  const catalog = openDatabase(server.databasePath);
  const capability = catalog
    .prepare(
      `SELECT key FROM capabilities WHERE type = 'boolean' AND NOT EXISTS
         (SELECT 1 FROM account_overrides o WHERE o.account_id = 'acct_000001' AND o.capability_key = key)`,
    )
    .pluck()
    .get() as string;
  catalog.close();
  let grant = false;
  for (const hold of HOLDS_MS) {
    const statuses: Record<string, number> = {};
    const latency: number[] = [];
    for (let trial = 0; trial < TRIALS; trial += 1) {
      const holder = spawn(
        process.execPath,
        ['benchmarks/feasibility/lock-holder.ts', server.databasePath, String(hold)],
        { stdio: ['ignore', 'pipe', 'inherit'] },
      );
      const exited = once(holder, 'close');
      await once(holder.stdout, 'data');
      grant = !grant;
      const start = now();
      const response = await fetch(url + capability, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          grant
            ? { effect: 'grant', value: true, expectedRevision: revision }
            : { effect: 'revoke', expectedRevision: revision },
        ),
      });
      const body = (await response.json()) as { entry?: { revision: number } };
      latency.push(ms(start));
      statuses[String(response.status)] = (statuses[String(response.status)] ?? 0) + 1;
      if (body.entry === undefined) grant = !grant;
      else revision = body.entry.revision;
      await exited;
    }
    contention.push({ holdMs: hold, statuses, latencyMs: percentiles(latency) });
  }
  report['lockContention'] = contention;
  await server.stop();

  // Direct measurements on the same database, now quiescent.
  const db = openDatabase(server.databasePath);
  const setting = (name: string) => db.pragma(name, { simple: true });
  report['settings'] = Object.fromEntries(
    [
      'journal_mode',
      'synchronous',
      'fullfsync',
      'checkpoint_fullfsync',
      'busy_timeout',
      'wal_autocheckpoint',
    ].map((name) => [name, setting(name)]),
  );

  let commitStart = 0n;
  const commits: number[] = [];
  const edits = createManagementService({
    db,
    actors: [],
    hooks: {
      beforeCommit: () => (commitStart = now()),
      afterCommit: () => commits.push(ms(commitStart)),
    },
  });
  const planGrant = db
    .prepare(
      `SELECT g.plan_id AS plan, g.capability_key AS key, g.revision FROM plan_grants g
         JOIN capabilities c ON c.key = g.capability_key WHERE c.type = 'integer' LIMIT 1`,
    )
    .get() as { plan: string; key: string; revision: number };
  let token = planGrant.revision;
  const edit = (k: number) => {
    const outcome = edits.edit({
      subjectKind: 'plan',
      subjectId: planGrant.plan,
      capabilityKey: planGrant.key,
      after: { value: k % 2 === 0 ? 1001 : 1002 },
      expectedRevision: token,
      actor: null,
      reason: null,
    });
    if (outcome.status !== 'committed') throw new Error(`edit ${String(k)}: ${outcome.status}`);
    token = outcome.policyRevision;
  };
  for (let k = 0; k < EDITS; k += 1) edit(k);
  report['commitMs'] = percentiles(commits);

  // One checkpoint of an accumulated WAL. Auto-checkpoint is off for this step only.
  db.pragma('wal_checkpoint(TRUNCATE)');
  db.pragma('wal_autocheckpoint = 0');
  for (let k = 0; k < EDITS; k += 1) edit(k);
  const walBytes = statSync(`${server.databasePath}-wal`).size;
  const checkpointStart = now();
  db.pragma('wal_checkpoint(TRUNCATE)');
  report['checkpoint'] = {
    edits: EDITS,
    walBytes,
    ms: Math.round(ms(checkpointStart) * 100) / 100,
  };
  db.pragma('wal_autocheckpoint = 1000');

  // The evaluation query before and after a long history.
  const repository = createEvaluationRepository(db);
  const accounts = db.prepare('SELECT id FROM accounts LIMIT 1000').pluck().all() as string[];
  const timeReads = () => {
    const start = now();
    for (let i = 0; i < READS; i += 1) {
      repository.read(accounts[i % accounts.length] ?? '', planGrant.key);
    }
    return Math.round((ms(start) / READS) * 1000 * 100) / 100;
  };
  const rows = () => db.prepare('SELECT count(*) FROM policy_history').pluck().get() as number;
  const before = { historyRows: rows(), microsecondsPerRead: timeReads() };
  const insert = db.prepare(
    `INSERT INTO policy_history (at, subject_kind, subject_id, capability_key, operation, "before", "after")
     VALUES ('2026-01-01T00:00:00.000Z', 'plan', ?, ?, 'update', '{"value":1}', '{"value":2}')`,
  );
  db.transaction(() => {
    for (let i = 0; i < HISTORY_ROWS; i += 1) insert.run(planGrant.plan, planGrant.key);
  })();
  report['evaluationQuery'] = {
    plan: db
      .prepare(`EXPLAIN QUERY PLAN ${EVALUATION_QUERY}`)
      .all({ account: accounts[0], capability: planGrant.key }),
    before,
    after: { historyRows: rows(), microsecondsPerRead: timeReads() },
  };
  db.close();

  const directory = path.resolve('var/feasibility');
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `sqlite-${new Date().toISOString().replaceAll(':', '-')}.json`);
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n${file}\n`);
} finally {
  await server.dispose();
}
