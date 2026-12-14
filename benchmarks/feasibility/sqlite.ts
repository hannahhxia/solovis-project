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
  const readPolicy = catalog
    .prepare(
      "SELECT effect, value, revision FROM account_overrides WHERE account_id = 'acct_000001' AND capability_key = ?",
    )
    .raw();
  const revisionOfHistory = catalog
    .prepare('SELECT COALESCE(MAX(id), 0) FROM policy_history')
    .pluck();
  let grant = false;
  try {
    for (const hold of HOLDS_MS) {
      const statuses: Record<string, number> = {};
      const latency: number[] = [];
      const releaseBeforeResponse: boolean[] = [];
      const keepUntilResponse = hold >= 50;
      for (let trial = 0; trial < TRIALS; trial += 1) {
        const before = [readPolicy.all(capability), revisionOfHistory.get()];
        const holder = spawn(
          process.execPath,
          [
            'benchmarks/feasibility/lock-holder.ts',
            server.databasePath,
            String(hold),
            keepUntilResponse ? 'acknowledged' : 'timed',
          ],
          { stdio: ['pipe', 'pipe', 'inherit'] },
        );
        const exited = once(holder, 'close');
        let output = '';
        holder.stdout.on('data', (chunk: Buffer) => {
          output += chunk.toString();
        });
        try {
          await once(holder.stdout, 'data', { signal: AbortSignal.timeout(5_000) });
          if (!output.includes('locked\n')) throw new Error('lock holder did not acquire a lock');
          grant = !grant;
          const start = now();
          const response = await fetch(url + capability, {
            method: 'PUT',
            redirect: 'error',
            signal: AbortSignal.timeout(2_000),
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(
              grant
                ? { effect: 'grant', value: true, expectedRevision: revision }
                : { effect: 'revoke', expectedRevision: revision },
            ),
          });
          const body = (await response.json()) as {
            entry?: { revision: number };
            changed?: boolean;
            error?: { code?: string; details?: { outcome?: string } };
          };
          latency.push(ms(start));
          statuses[String(response.status)] = (statuses[String(response.status)] ?? 0) + 1;
          releaseBeforeResponse.push(output.includes('released\n'));
          if (keepUntilResponse) holder.stdin.end('release\n');
          const [code] = (await exited) as [number | null];
          if (code !== 0 || !output.includes('released\n'))
            throw new Error('lock holder failed to release');
          const after = [readPolicy.all(capability), revisionOfHistory.get()];
          if (response.status === 503) {
            if (
              body.error?.code !== 'storage_unavailable' ||
              body.error.details?.outcome !== 'not_committed' ||
              JSON.stringify(after) !== JSON.stringify(before)
            ) {
              throw new Error('lock rejection changed state or had the wrong outcome');
            }
            grant = !grant;
          } else if (
            !keepUntilResponse &&
            (response.status === 200 || response.status === 201) &&
            body.changed === true &&
            body.entry !== undefined &&
            body.entry.revision === after[1] &&
            after[1] !== before[1]
          ) {
            revision = body.entry.revision;
          } else {
            throw new Error(`unexpected lock-probe response ${String(response.status)}`);
          }
        } finally {
          if (holder.exitCode === null && holder.signalCode === null) holder.kill('SIGKILL');
          await exited;
        }
      }
      contention.push({
        minimumHoldMs: hold,
        heldThroughResponse: keepUntilResponse,
        statuses,
        releaseObservedBeforeResponse: releaseBeforeResponse.filter(Boolean).length,
        latencyMs: percentiles(latency),
      });
    }
  } finally {
    catalog.close();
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
  const truncate = () => {
    const result = (
      db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number; log: number; checkpointed: number }[]
    )[0];
    if (
      result?.busy !== 0 ||
      result.log !== 0 ||
      result.checkpointed !== 0 ||
      statSync(`${server.databasePath}-wal`).size !== 0
    ) {
      throw new Error('TRUNCATE did not finish and empty the WAL');
    }
    return result;
  };
  truncate();
  db.pragma('wal_autocheckpoint = 0');
  for (let k = 0; k < EDITS; k += 1) edit(k);
  const walBytes = statSync(`${server.databasePath}-wal`).size;
  const checkpointStart = now();
  const checkpointResult = truncate();
  report['checkpoint'] = {
    edits: EDITS,
    walBytes,
    result: checkpointResult,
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
