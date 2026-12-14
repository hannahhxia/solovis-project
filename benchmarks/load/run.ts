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
import { checkSeedBaseline } from './baseline.ts';
import type { ScheduledRequest } from '../checker/schedule.ts';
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
if (
  (values.profile !== 'demo' && values.profile !== 'acceptance') ||
  (values.edits !== 'on' && values.edits !== 'off') ||
  !Number.isSafeInteger(rate) ||
  rate <= 0 ||
  !Number.isSafeInteger(warmupSeconds) ||
  warmupSeconds < 0 ||
  !Number.isSafeInteger(seconds) ||
  seconds <= 0 ||
  !Number.isSafeInteger(rate * seconds) ||
  !Number.isSafeInteger(seconds * 1e9)
) {
  process.stderr.write('invalid profile, edit mode, rate, warm-up or duration\n');
  process.exit(3);
}

const now = () => process.hrtime.bigint();
const ms = (from: bigint, to: bigint) => Number(to - from) / 1e6;
const sleep = (milliseconds: number) => new Promise((settle) => setTimeout(settle, milliseconds));

interface Exchange extends TraceRequest {
  readonly due: string;
  /** When the scheduler queued it; the wait after this is queueing, not lateness. */
  queued?: bigint;
}

function missed(planned: ScheduledRequest): Exchange {
  return {
    kind: 'request',
    seq: planned.seq,
    method: planned.method,
    path: planned.path,
    actor: null,
    requestBody: null,
    due: planned.due,
    start: String(now()),
    end: null,
    status: null,
    responseBody: null,
  };
}

async function send(
  base: string,
  planned: ScheduledRequest,
  body: string | null,
): Promise<Exchange> {
  const exchange = missed(planned);
  const remaining = Math.ceil(DEADLINE_MS - ms(BigInt(planned.due), BigInt(exchange.start)));
  if (remaining <= 0) return exchange;
  try {
    const response = await fetch(base + planned.path, {
      method: planned.method,
      redirect: 'error',
      ...(body === null ? {} : { body, headers: { 'content-type': 'application/json' } }),
      signal: AbortSignal.timeout(remaining),
    });
    const text = await response.text();
    JSON.parse(text);
    return {
      ...exchange,
      requestBody: body,
      status: response.status,
      responseBody: text,
      end: String(now()),
    };
  } catch {
    return { ...exchange, requestBody: body };
  }
}

function withinDeadline(exchange: Exchange): boolean {
  return exchange.end !== null && ms(BigInt(exchange.due), BigInt(exchange.end)) <= DEADLINE_MS;
}

function successfulRead(exchange: Exchange): boolean {
  return exchange.status === 200 && withinDeadline(exchange);
}

function successfulWrite(exchange: Exchange): boolean {
  if ((exchange.status !== 200 && exchange.status !== 201) || !withinDeadline(exchange))
    return false;
  const body: unknown = JSON.parse(exchange.responseBody ?? 'null');
  if (
    typeof body !== 'object' ||
    body === null ||
    !('changed' in body) ||
    body.changed !== true ||
    !('entry' in body) ||
    typeof body.entry !== 'object' ||
    body.entry === null ||
    !('revision' in body.entry) ||
    typeof body.entry.revision !== 'number'
  )
    return false;
  return Number.isSafeInteger(body.entry.revision) && body.entry.revision > 0;
}

/** Sends planned reads without slowing the schedule down for replies. */
async function openLoop(
  plan: readonly ScheduledRequest[],
  read: (planned: ScheduledRequest) => Promise<Exchange>,
) {
  const results: Exchange[] = [];
  const pending = new Set<Promise<void>>();
  const queue: { planned: ScheduledRequest; queued: bigint }[] = [];
  let next = 0;
  let dropped = 0;
  const pump = () => {
    while (pending.size < MAX_IN_FLIGHT) {
      const item = queue.shift();
      if (item === undefined) return;
      const task = read(item.planned).then((result) => {
        result.queued = item.queued;
        results.push(result);
        pending.delete(task);
        pump();
      });
      pending.add(task);
    }
  };
  while (next < plan.length) {
    const at = now();
    for (let planned = plan[next]; planned !== undefined; planned = plan[++next]) {
      if (BigInt(planned.due) > at) break;
      if (queue.length >= MAX_QUEUED) {
        dropped += 1;
        results.push(missed(planned));
      } else queue.push({ planned, queued: now() });
    }
    pump();
    await sleep(1);
  }
  while (pending.size > 0 || queue.length > 0) await sleep(1);
  return { results, dropped };
}

/** Nearest-rank percentiles, in milliseconds. */
function percentiles(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => {
    const value = sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
    return value ?? null;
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
function affectedCoverage(
  manifest: SeedManifest,
  reads: Exchange[],
  writes: Exchange[],
  windowEnd: bigint,
) {
  const planOf = new Map(manifest.accounts.map(([id, , plan]) => [id, plan]));
  const parsed = reads.flatMap((r) => {
    if (!successfulRead(r) || r.end === null) return [];
    const [, , , account = '', , key = ''] = r.path.split('/');
    const body = JSON.parse(r.responseBody ?? 'null') as Partial<Decision> | null;
    if (
      typeof body?.type !== 'string' ||
      typeof body.allowed !== 'boolean' ||
      typeof body.policyRevision !== 'number' ||
      typeof body.explanation?.source !== 'string'
    )
      return [];
    return [
      {
        seq: r.seq,
        account,
        key,
        body: body as Decision,
        start: BigInt(r.start),
        end: BigInt(r.end),
      },
    ];
  });
  const mix: Record<string, number> = {};
  for (const { body } of parsed) {
    const name = `${body.type}/${body.explanation.source}/${body.allowed ? 'allowed' : 'denied'}`;
    mix[name] = (mix[name] ?? 0) + 1;
  }
  const second = 1_000_000_000n;
  const edits = writes.flatMap((w) => {
    if (!successfulWrite(w) || w.end === null) return [];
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
        seq: w.seq,
        revision,
        before: affected.filter((r) => r.end < start && r.end >= start - second).length,
        after: affected.filter(
          (r) =>
            r.start > end &&
            r.start <= end + second &&
            r.start < windowEnd &&
            r.body.policyRevision >= revision,
        ).length,
        during: during.map((read) => read.seq),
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
      readsOverlapping: new Set(mine.flatMap((e) => e.during)).size,
      editsWithOverlap: mine.filter((e) => e.during.length > 0).length,
      editsWithNoOverlap: mine.filter((e) => e.during.length === 0).length,
      editsSeenBothWays: mine.filter((e) => e.sawBoth).length,
    };
  };
  return {
    plan: summary('plan'),
    override: summary('override'),
    decisionMix: mix,
    perEdit: edits.map(({ during, ...edit }) => ({ ...edit, during: during.length })),
  };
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
  checkSeedBaseline(server.databasePath, manifest);
  const workload = createWorkload(manifest);
  const readUrl = (index: number) => {
    const { accountId, capabilityKey } = workload.read(index);
    return `/v1/accounts/${accountId}/entitlements/${capabilityKey}`;
  };
  const makeReadPlan = (paths: readonly string[], start: bigint): ScheduledRequest[] =>
    paths.map((path, seq) => ({
      seq,
      path,
      method: 'GET',
      intent: null,
      due: String(start + BigInt(Math.round((seq * 1e9) / rate))),
    }));
  const warmupPaths = Array.from({ length: Math.round(rate * warmupSeconds) }, (_, i) =>
    readUrl(i),
  );
  const read = (planned: ScheduledRequest) => send(server.baseUrl, planned, null);
  const warmup = await openLoop(makeReadPlan(warmupPaths, now()), read);
  const walBefore = fileSize(`${server.databasePath}-wal`);

  const paths = Array.from({ length: Math.round(rate * seconds) }, (_, i) => readUrl(i));
  const editPlan = Array.from({ length: withEdits ? seconds : 0 }, (_, i) => workload.edit(i));
  const delay = monitorEventLoopDelay({ resolution: 10 });
  // Reserve time to materialize the schedule before the common read/write origin.
  const windowStart = now() + 500_000_000n;
  const windowEnd = windowStart + BigInt(seconds * 1e9);
  const readPlan = makeReadPlan(paths, windowStart);
  const writePlan = editPlan.map((edit, k): ScheduledRequest => {
    const { expectedRevision: _, ...intent } = edit.body(null) as { expectedRevision: null };
    return {
      seq: readPlan.length + k,
      method: 'PUT',
      path: edit.path,
      intent,
      due: String(windowStart + BigInt((k + 0.5) * 1e9)),
    };
  });
  if (now() >= windowStart) throw new Error('schedule preparation exceeded its lead time');
  while (now() + 2_000_000n < windowStart) await sleep(1);
  delay.enable();
  const tokens = new Map(workload.seededTokens);
  const writes: Exchange[] = [];
  const writer = async () => {
    let usable = true;
    for (const planned of writePlan) {
      const due = BigInt(planned.due);
      while (now() < due) await sleep(1);
      if (!usable) {
        writes.push(missed(planned));
        continue;
      }
      const body = JSON.stringify({
        ...planned.intent,
        expectedRevision: tokens.get(planned.path) ?? null,
      });
      const result = await send(server.baseUrl, planned, body);
      writes.push(result);
      if (successfulWrite(result)) {
        const saved = JSON.parse(result.responseBody ?? '') as { entry: { revision: number } };
        tokens.set(planned.path, saved.entry.revision);
      } else usable = false;
    }
  };
  const [measured] = await Promise.all([openLoop(readPlan, read), writer()]);
  delay.disable();
  const schedule = [...readPlan, ...writePlan];
  const requestCount = schedule.length;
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
  const schedulePath = path.join(directory, 'schedule.json');
  writeFileSync(schedulePath, JSON.stringify(schedule));
  const checker = spawnSync(
    process.execPath,
    [
      'benchmarks/checker/cli.ts',
      tracePath,
      '--manifest',
      path.join(directory, 'manifest.json'),
      '--schedule',
      schedulePath,
    ],
    { encoding: 'utf8' },
  );

  // ---- figures ----
  const reads = measured.results;
  const good = reads.filter(successfulRead);
  const inWindow = good.filter((r) => BigInt(r.end ?? 0) < windowEnd);
  const due = (r: Exchange) => BigInt(r.due);
  const late = reads.filter((r) => r.end !== null && !withinDeadline(r));
  const dispatched = percentiles(good.map((r) => ms(BigInt(r.start), BigInt(r.end ?? 0))));
  const fromDue = percentiles(good.map((r) => ms(due(r), BigInt(r.end ?? 0))));
  const lateness = percentiles(reads.map((r) => ms(due(r), r.queued ?? due(r))));
  const queueing = percentiles(reads.map((r) => ms(r.queued ?? due(r), BigInt(r.start))));
  const written = writes.filter(successfulWrite);
  const coverage = affectedCoverage(manifest, reads, writes, windowEnd);
  const excessDelay = (nanoseconds: number) => nanoseconds / 1e6 - 10;
  const harnessDelayP99 = Math.max(0, excessDelay(delay.percentile(99)));
  const achieved = inWindow.length / seconds;
  const warmupFailed = warmup.results.filter((r) => !successfulRead(r)).length;
  const failures = reads.length - good.length + warmupFailed;
  const within = (p: ReturnType<typeof percentiles>) =>
    p.p50 !== null && p.p50 <= 5 && (p.p95 ?? Infinity) <= 10 && (p.p99 ?? Infinity) <= 20;
  const criteria = {
    throughput: achieved >= 2000,
    latencyFromDispatch: within(dispatched),
    latencyFromDue: within(fromDue),
    noFailures:
      failures === 0 &&
      warmup.results.length === warmupPaths.length &&
      reads.length === readPlan.length &&
      written.length === writePlan.length &&
      exitCode === 0 &&
      metricsLine !== undefined,
    generatorWithinBounds: (lateness.p99 ?? Infinity) <= 5 && harnessDelayP99 <= 5,
    checker:
      checker.status === 0 &&
      (!withEdits ||
        (coverage.plan.readsOverlapping > 0 && coverage.override.readsOverlapping > 0)),
  };
  // Candidate D7 floors are reported for rehearsals without changing M2 criteria.
  const proposedCoverage = {
    eachEditHasBeforeAndAfter:
      coverage.perEdit.length === writePlan.length &&
      coverage.perEdit.every((edit) => edit.before >= 50 && edit.after >= 50),
    bothEditKindsHaveSpread: [coverage.plan, coverage.override].every(
      (kind) => kind.readsOverlapping >= 10 && kind.editsWithOverlap >= 3,
    ),
    allDecisionCombinations: ['boolean', 'integer', 'enum'].every((type) =>
      ['plan/allowed', 'override/allowed', 'override/denied', 'default/denied'].every(
        (decision) => (coverage.decisionMix[`${type}/${decision}`] ?? 0) >= 10,
      ),
    ),
  };
  const invalid =
    !criteria.noFailures ||
    !criteria.generatorWithinBounds ||
    checker.status === 3 ||
    checker.status === null ||
    (withEdits &&
      (coverage.plan.readsOverlapping === 0 || coverage.override.readsOverlapping === 0));
  process.exitCode = invalid
    ? 3
    : checker.status === 1
      ? 1
      : Object.values(criteria).every(Boolean)
        ? 0
        : 2;
  const report = {
    profile,
    edits: withEdits,
    power,
    node: process.version,
    offeredRate: rate,
    windowSeconds: seconds,
    reads: {
      scheduled: Math.round(rate * seconds),
      completed: reads.filter((r) => r.end !== null).length,
      successful: good.length,
      dropped: measured.dropped,
      pastDeadline: late.length,
      otherFailures: reads.length - good.length - late.length - measured.dropped,
      achievedPerSecond: achieved,
    },
    latencyMs: { fromDispatch: dispatched, fromDue },
    writes: {
      scheduled: withEdits ? seconds : 0,
      succeeded: written.length,
      latencyMs: percentiles(written.map((w) => ms(BigInt(w.start), BigInt(w.end ?? 0)))),
    },
    coverage,
    proposedCoverage: seconds === 60 && withEdits ? proposedCoverage : null,
    warmup: { completed: warmup.results.length, failed: warmupFailed },
    generator: { latenessMs: lateness, queueingMs: queueing, eventLoopDelayP99Ms: harnessDelayP99 },
    server: { exitCode, ...(metricsLine === undefined ? {} : (JSON.parse(metricsLine) as object)) },
    walBytes: { before: walBefore, after: walAfter },
    checker: { exitCode: checker.status, output: `${checker.stdout}${checker.stderr}`.trim() },
    criteria,
    exitCode: process.exitCode,
    verdict:
      process.exitCode === 0
        ? 'meets the criteria'
        : invalid
          ? 'invalid or inconclusive evidence'
          : 'does not meet the criteria',
    directory,
  };
  writeFileSync(path.join(directory, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  process.exitCode = 3;
  throw error;
} finally {
  await server.dispose();
}
