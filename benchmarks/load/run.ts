/**
 * Open-loop feasibility run over real HTTP (M2-T05; criteria recorded in
 * docs/evidence/m2-feasibility-plan.md). Not the R2 acceptance benchmark.
 *
 *   npm run build && node benchmarks/load/run.ts [--edits on|off] [--profile acceptance]
 */
import Database from 'better-sqlite3';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { launch } from '../../tests/support/launcher.ts';
import { readSeedManifest, type SeedManifest } from '../../tests/reference/manifest.ts';
import {
  TRACE_CLOCK,
  TRACE_VERSION,
  type TraceRecord,
  type TraceRequest,
} from '../checker/trace.ts';
import { createWorkload } from './workload.ts';

const MAX_IN_FLIGHT = 128;
const MAX_QUEUED = 256;
const DEADLINE_MS = 2_000;

const { values } = parseArgs({
  options: {
    profile: { type: 'string', default: 'acceptance' },
    edits: { type: 'string', default: 'on' },
    rate: { type: 'string', default: '2050' },
    warmup: { type: 'string', default: '10' },
    duration: { type: 'string', default: '15' },
    out: { type: 'string', default: 'var/feasibility' },
  },
});
const profile = values.profile === 'demo' ? 'demo' : 'acceptance';
const withEdits = values.edits === 'on';
const rate = Number(values.rate);
const warmupSeconds = Number(values.warmup);
const seconds = Number(values.duration);

const now = () => process.hrtime.bigint();
const ms = (from: bigint, to: bigint) => Number(to - from) / 1e6;
const sleep = (milliseconds: number) => new Promise((settle) => setTimeout(settle, milliseconds));

interface Exchange extends TraceRequest {
  readonly due: string;
  /** When the scheduler queued it; the wait after this is queueing, not lateness. */
  queued?: bigint;
}

let seq = 0;
async function send(
  base: string,
  method: 'GET' | 'PUT',
  url: string,
  body: string | null,
  due: bigint,
): Promise<Exchange> {
  const number = seq++;
  const start = now();
  let status: number | null = null;
  let text: string | null = null;
  let end: bigint | null = null;
  try {
    const remaining = Math.max(1, Math.ceil(DEADLINE_MS - ms(due, start)));
    const response = await fetch(base + url, {
      method,
      ...(body === null ? {} : { body, headers: { 'content-type': 'application/json' } }),
      signal: AbortSignal.timeout(remaining),
    });
    status = response.status;
    text = await response.text();
    JSON.parse(text);
    end = now();
  } catch {
    // Left without an end: counted as a failure.
  }
  return {
    kind: 'request',
    seq: number,
    method,
    path: url,
    actor: null,
    requestBody: body,
    start: String(start),
    end: end === null ? null : String(end),
    status,
    responseBody: text,
    due: String(due),
  };
}

/** Sends `count` reads at their planned times, without slowing down for replies. */
async function openLoop(count: number, read: (index: number, due: bigint) => Promise<Exchange>) {
  const results: Exchange[] = [];
  const pending = new Set<Promise<void>>();
  const queue: [number, bigint, bigint][] = [];
  const interval = 1e9 / rate;
  const began = now();
  let next = 0;
  let dropped = 0;
  const pump = () => {
    while (pending.size < MAX_IN_FLIGHT) {
      const item = queue.shift();
      if (item === undefined) return;
      const task = read(item[0], item[1]).then((result) => {
        result.queued = item[2];
        results.push(result);
        pending.delete(task);
        pump();
      });
      pending.add(task);
    }
  };
  while (next < count) {
    const at = now();
    for (; next < count; next += 1) {
      const due = began + BigInt(Math.round(next * interval));
      if (due > at) break;
      if (queue.length >= MAX_QUEUED) dropped += 1;
      else queue.push([next, due, now()]);
    }
    pump();
    await sleep(1);
  }
  while (pending.size > 0 || queue.length > 0) await sleep(1);
  return { results, dropped, began };
}

/** Nearest-rank percentiles, in milliseconds. */
function percentiles(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => {
    const value = sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
    return value === undefined ? null : Math.round(value * 100) / 100;
  };
  return { count: sorted.length, p50: at(50), p95: at(95), p99: at(99), max: at(100) };
}

interface Decision {
  readonly type: string;
  readonly allowed: boolean;
  readonly policyRevision: number;
  readonly explanation: { readonly source: string };
}

/**
 * Coverage of the entries actually being edited (O25): an edit is only tested
 * by reads it could change. For a plan edit, reads by accounts on the plan that
 * no override decides; for an override edit, reads by that account.
 */
function affectedCoverage(manifest: SeedManifest, reads: Exchange[], writes: Exchange[]) {
  const planOf = new Map(manifest.accounts.map(([id, , plan]) => [id, plan]));
  const parsed = reads.flatMap((r) => {
    if (r.status !== 200 || r.end === null) return [];
    const [, , , account = '', , key = ''] = r.path.split('/');
    const body = JSON.parse(r.responseBody ?? '') as Decision;
    return [{ account, key, body, start: BigInt(r.start), end: BigInt(r.end) }];
  });
  const mix: Record<string, number> = {};
  for (const { body } of parsed) {
    const name = `${body.type}/${body.explanation.source}/${body.allowed ? 'allowed' : 'denied'}`;
    mix[name] = (mix[name] ?? 0) + 1;
  }
  const second = 1_000_000_000n;
  const edits = writes.flatMap((w) => {
    if (w.end === null || (w.status !== 200 && w.status !== 201)) return [];
    const [, , root, subject = '', , key = ''] = w.path.split('/');
    const kind = root === 'plans' ? 'plan' : 'override';
    const revision = (JSON.parse(w.responseBody ?? '') as { policyRevision: number })
      .policyRevision;
    const [start, end] = [BigInt(w.start), BigInt(w.end)];
    const affected = parsed.filter(
      (r) =>
        r.key === key &&
        (kind === 'override'
          ? r.account === subject
          : planOf.get(r.account) === subject && r.body.explanation.source !== 'override'),
    );
    const during = affected.filter((r) => r.start <= end && r.end >= start);
    return [
      {
        kind,
        before: affected.filter((r) => r.end < start && r.end >= start - second).length,
        after: affected.filter((r) => r.start > end && r.start <= end + second).length,
        during: during.length,
        sawBoth:
          during.some((r) => r.body.policyRevision < revision) &&
          during.some((r) => r.body.policyRevision >= revision),
      },
    ];
  });
  const summary = (kind: string) => {
    const mine = edits.filter((e) => e.kind === kind);
    return {
      edits: mine.length,
      fewestReadsInSecondBefore: Math.min(...mine.map((e) => e.before)),
      fewestReadsInSecondAfter: Math.min(...mine.map((e) => e.after)),
      readsOverlapping: mine.reduce((total, e) => total + e.during, 0),
      editsWithNoOverlap: mine.filter((e) => e.during === 0).length,
      editsSeenBothWays: mine.filter((e) => e.sawBoth).length,
    };
  };
  return { plan: summary('plan'), override: summary('override'), decisionMix: mix };
}

const fileSize = (file: string) => {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
};

function powerSource(): string {
  try {
    return /'([^']+)'/.exec(execFileSync('pmset', ['-g', 'batt']).toString())?.[1] ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The quiescent database, read directly, for the checker. */
function finalRecord(file: string, requestCount: number): TraceRecord {
  const db = new Database(file, { readonly: true });
  try {
    const history = db
      .prepare(
        `SELECT id, subject_kind AS subjectKind, subject_id AS subjectId,
                capability_key AS capabilityKey, actor, operation,
                "before", "after", reason FROM policy_history ORDER BY id`,
      )
      .all();
    const current = db
      .prepare(
        `SELECT 'plan' AS subjectKind, plan_id AS subjectId, capability_key AS capabilityKey,
                NULL AS effect, value, revision FROM plan_grants
         UNION ALL
         SELECT 'account', account_id, capability_key, effect, value, revision
           FROM account_overrides`,
      )
      .all();
    return { kind: 'final', history, current, requestCount } as TraceRecord;
  } finally {
    db.close();
  }
}

const directory = path.resolve(
  values.out,
  `${new Date().toISOString().replaceAll(':', '-')}-${withEdits ? 'edits' : 'reads'}`,
);
mkdirSync(directory, { recursive: true });
const power = powerSource();
const server = await launch({ profile, env: { ENTITLEMENTS_METRICS: '1' } });
try {
  const manifest = readSeedManifest(server.manifestPath);
  const workload = createWorkload(manifest);
  const readUrl = (index: number) => {
    const { accountId, capabilityKey } = workload.read(index);
    return `/v1/accounts/${accountId}/entitlements/${capabilityKey}`;
  };
  const read = (index: number, due: bigint) =>
    send(server.baseUrl, 'GET', readUrl(index), null, due);

  const warmup = await openLoop(Math.round(rate * warmupSeconds), read);
  const walBefore = fileSize(`${server.databasePath}-wal`);

  const delay = monitorEventLoopDelay({ resolution: 10 });
  const recordedFrom = seq;
  delay.enable();
  const windowStart = now();
  const windowEnd = windowStart + BigInt(seconds * 1e9);
  const tokens = new Map(workload.seededTokens);
  const writes: Exchange[] = [];
  const writer = async () => {
    for (let k = 0; withEdits && k < seconds; k += 1) {
      const due = windowStart + BigInt((k + 0.5) * 1e9);
      while (now() < due) await sleep(1);
      const edit = workload.edit(k);
      const body = JSON.stringify(edit.body(tokens.get(edit.path) ?? null));
      const result = await send(server.baseUrl, 'PUT', edit.path, body, due);
      writes.push(result);
      if (result.status !== 200 && result.status !== 201) return;
      const saved = JSON.parse(result.responseBody ?? '') as { entry: { revision: number } };
      tokens.set(edit.path, saved.entry.revision);
    }
  };
  const [measured] = await Promise.all([openLoop(Math.round(rate * seconds), read), writer()]);
  delay.disable();
  // Counted at dispatch, so that a record lost afterwards is noticed.
  const requestCount = seq - recordedFrom;
  const walAfter = fileSize(`${server.databasePath}-wal`);

  const exitCode = await server.stop();
  const metricsLine = /^metrics (.+)$/m.exec(server.output())?.[1];

  // ---- trace ----
  const records: TraceRecord[] = [
    {
      kind: 'header',
      version: TRACE_VERSION,
      clock: TRACE_CLOCK,
      profile,
      manifestSha256: server.manifestSha256,
    },
    ...[...measured.results, ...writes].map(({ queued: _, ...record }) => record),
    finalRecord(server.databasePath, requestCount),
  ];
  const tracePath = path.join(directory, 'trace.jsonl');
  writeFileSync(tracePath, records.map((record) => JSON.stringify(record)).join('\n') + '\n');
  // The checker compares the bytes, so the original file is kept.
  copyFileSync(server.manifestPath, path.join(directory, 'manifest.json'));
  const checker = spawnSync(
    process.execPath,
    ['benchmarks/checker/cli.ts', tracePath, '--manifest', path.join(directory, 'manifest.json')],
    { encoding: 'utf8' },
  );

  // ---- figures ----
  const reads = measured.results;
  const good = reads.filter((r) => r.status === 200 && r.end !== null);
  const inWindow = good.filter((r) => BigInt(r.end ?? 0) <= windowEnd);
  const due = (r: Exchange) => BigInt(r.due);
  const late = good.filter((r) => ms(due(r), BigInt(r.end ?? 0)) > DEADLINE_MS);
  const dispatched = percentiles(good.map((r) => ms(BigInt(r.start), BigInt(r.end ?? 0))));
  const fromDue = percentiles(good.map((r) => ms(due(r), BigInt(r.end ?? 0))));
  const lateness = percentiles(reads.map((r) => ms(due(r), r.queued ?? due(r))));
  const queueing = percentiles(reads.map((r) => ms(r.queued ?? due(r), BigInt(r.start))));
  const written = writes.filter((w) => w.status === 200 || w.status === 201);
  const coverage = affectedCoverage(manifest, reads, writes);
  const rounded = (nanoseconds: number) => Math.round((nanoseconds / 1e6 - 10) * 100) / 100;
  const harnessDelayP99 = Math.max(0, rounded(delay.percentile(99)));
  const achieved = Math.round((inWindow.length / seconds) * 10) / 10;
  const warmupFailed = warmup.results.filter((r) => r.status !== 200).length + warmup.dropped;
  const failures = reads.length - good.length + measured.dropped + late.length + warmupFailed;
  const within = (p: ReturnType<typeof percentiles>) =>
    p.p50 !== null && p.p50 <= 5 && (p.p95 ?? Infinity) <= 10 && (p.p99 ?? Infinity) <= 20;
  const criteria = {
    throughput: achieved >= 2000,
    latencyFromDispatch: within(dispatched),
    latencyFromDue: within(fromDue),
    noFailures: failures === 0 && (!withEdits || written.length === seconds),
    checker:
      checker.status === 0 &&
      (!withEdits ||
        (coverage.plan.readsOverlapping > 0 && coverage.override.readsOverlapping > 0)),
  };
  const report = {
    profile,
    edits: withEdits,
    power,
    node: process.version,
    offeredRate: rate,
    windowSeconds: seconds,
    reads: {
      scheduled: Math.round(rate * seconds),
      completed: reads.length,
      successful: good.length,
      dropped: measured.dropped,
      pastDeadline: late.length,
      otherFailures: reads.length - good.length,
      achievedPerSecond: achieved,
    },
    latencyMs: { fromDispatch: dispatched, fromDue },
    writes: {
      scheduled: withEdits ? seconds : 0,
      succeeded: written.length,
      latencyMs: percentiles(written.map((w) => ms(BigInt(w.start), BigInt(w.end ?? 0)))),
    },
    coverage,
    warmup: { completed: warmup.results.length, failed: warmupFailed },
    generator: { latenessMs: lateness, queueingMs: queueing, eventLoopDelayP99Ms: harnessDelayP99 },
    server: { exitCode, ...(metricsLine === undefined ? {} : (JSON.parse(metricsLine) as object)) },
    walBytes: { before: walBefore, after: walAfter },
    checker: { exitCode: checker.status, output: `${checker.stdout}${checker.stderr}`.trim() },
    criteria,
    verdict: Object.values(criteria).every(Boolean)
      ? 'meets the criteria'
      : (lateness.p99 ?? 0) > 5 || harnessDelayP99 > 5
        ? 'inconclusive: the generator may set these numbers'
        : 'does not meet the criteria',
    directory,
  };
  writeFileSync(path.join(directory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} finally {
  await server.dispose();
}
