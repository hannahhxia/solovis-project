/**
 * One measured run against a fresh server on a fresh database (D18 O23, O25):
 * warm-up, drain, then the window of open-loop reads with one serial writer.
 * Everything the checkers need is written to the output directory; judging the
 * run is not done here.
 */
import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import path from 'node:path';
import { launch } from '../../tests/support/launcher.ts';
import { readSeedManifest } from '../../tests/reference/manifest.ts';
import type { ScheduledRequest } from '../checker/schedule.ts';
import { TRACE_CLOCK, TRACE_VERSION } from '../checker/trace.ts';
import { account, editSucceeded } from './accounting.ts';
import { checkSeedBaseline } from './baseline.ts';
import { coverage } from './coverage.ts';
import {
  DEADLINE_MS,
  MAX_IN_FLIGHT,
  MAX_QUEUED,
  NOTHING,
  ms,
  openLoop,
  realClock,
  send,
  type Exchange,
  type Phase,
} from './dispatch.ts';
import { percentiles } from './percentiles.ts';
import { planReads, planWrites } from './plan.ts';
import { connectionPool } from './pool.ts';
import { createWorkload, WORKLOAD_SEED } from './workload.ts';

export interface CaptureOptions {
  readonly profile: 'demo' | 'acceptance';
  readonly edits: boolean;
  readonly rate: number;
  readonly warmupSeconds: number;
  readonly seconds: number;
  readonly out: string;
  /** Run the server from its sources rather than the build. */
  readonly fromSource?: boolean;
  /** Test seam: stands between the harness and the server. */
  readonly intercept?: (request: typeof fetch) => typeof fetch;
}

const fileSize = (file: string) => {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
};

function output(command: string, args: string[]): string {
  try {
    return execFileSync(command, args, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return 'unknown';
  }
}

export function environment() {
  return {
    commit: output('git', ['rev-parse', 'HEAD']),
    uncommittedChanges: output('git', ['status', '--porcelain']) !== '',
    node: process.version,
    driver: `better-sqlite3 ${driverVersion()}`,
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model ?? 'unknown',
    cpus: os.cpus().length,
    memoryBytes: os.totalmem(),
    power: /'([^']+)'/.exec(output('pmset', ['-g', 'batt']))?.[1] ?? 'unknown',
  };
}

const CURRENT = `SELECT 'plan' AS subjectKind, plan_id AS subjectId,
    capability_key AS capabilityKey, NULL AS effect, value, revision FROM plan_grants
  UNION ALL
  SELECT 'account', account_id, capability_key, effect, value, revision FROM account_overrides`;
const HISTORY = `SELECT id, at, subject_kind AS subjectKind, subject_id AS subjectId,
    capability_key AS capabilityKey, actor, operation, "before", "after", reason
  FROM policy_history ORDER BY id`;

function readDatabase<T>(file: string, read: (db: Database.Database) => T): T {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    return db.transaction(() => read(db))();
  } finally {
    db.close();
  }
}

/** The server's description of its database, without naming the machine. */
function withoutHost(line: string): object {
  const { hostname: _, pid: __, ...rest } = JSON.parse(line) as Record<string, unknown>;
  return rest;
}

/** The installed driver's version. */
function driverVersion(): string {
  const file = new URL('../../node_modules/better-sqlite3/package.json', import.meta.url);
  return (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;
}

/** The bodies of every history page, as the API returned them, newest first. */
export async function historyPages(base: string, maxPages: number): Promise<string[]> {
  const pages: string[] = [];
  let before: number | null = null;
  do {
    if (pages.length >= maxPages) throw new Error('too many history pages');
    const query: string = before === null ? '' : `&before=${String(before)}`;
    const response = await fetch(`${base}/v1/history?limit=100${query}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
    const text = await response.text();
    if (response.status !== 200) throw new Error(`history read failed: ${text}`);
    pages.push(text);
    const next: unknown = (JSON.parse(text) as { nextBefore?: unknown }).nextBefore;
    if (
      next !== null &&
      (typeof next !== 'number' ||
        !Number.isSafeInteger(next) ||
        next <= 0 ||
        (before !== null && next >= before))
    )
      throw new Error('history cursor did not advance');
    before = next;
  } while (before !== null);
  return pages;
}

export async function capture(options: CaptureOptions) {
  const { profile, edits, rate, warmupSeconds, seconds } = options;
  const directory = path.resolve(
    options.out,
    `${new Date().toISOString().replaceAll(':', '-')}-${edits ? 'edits' : 'reads'}`,
  );
  mkdirSync(directory, { recursive: true });
  const env = environment();
  const { fromSource = false, intercept = (send: typeof fetch) => send } = options;
  // Every read in flight, and the one writer.
  const pool = connectionPool(MAX_IN_FLIGHT + 1);
  const request = intercept(pool.request);
  const server = await launch({ profile, fromSource, env: { ENTITLEMENTS_METRICS: '1' } });
  try {
    const manifest = readSeedManifest(server.manifestPath);
    checkSeedBaseline(server.databasePath, manifest);
    const initial = readDatabase(server.databasePath, (db) => ({
      kind: 'initial',
      historyCount: db.prepare('SELECT COUNT(*) FROM policy_history').pluck().get() as number,
      current: db.prepare(CURRENT).all(),
    }));
    const workload = createWorkload(manifest);
    const now = () => realClock.now();
    const reader = (phase: Phase) => (planned: ScheduledRequest) =>
      send(server.baseUrl, planned, phase, NOTHING, realClock, request);

    const warmupCount = Math.round(rate * warmupSeconds);
    const warmupStart = now() + 500_000_000n;
    const warmupPlan = planReads(workload, warmupCount, 0, warmupStart, rate);
    const warmup = await openLoop(warmupPlan, 'warmup', reader('warmup'));
    const walBefore = fileSize(`${server.databasePath}-wal`);

    const count = Math.round(rate * seconds);
    // Reserve time to build the schedule before the common read and write origin.
    const windowStart = now() + 1_000_000_000n;
    const windowEnd = windowStart + BigInt(Math.round(seconds * 1e9));
    const measuredPlan = planReads(workload, count, warmupCount, windowStart, rate);
    const planned = Array.from({ length: edits ? seconds : 0 }, (_, k) => workload.edit(k));
    const writePlan = planWrites(planned, warmupCount + count, windowStart);
    if (now() >= windowStart) throw new Error('schedule preparation exceeded its lead time');
    while (now() + 2_000_000n < windowStart) await realClock.sleep(1);

    const delay = monitorEventLoopDelay({ resolution: 10 });
    delay.enable();
    const cpuBefore = process.cpuUsage();
    const tokens = new Map(workload.seededTokens);
    const writer = async () => {
      const writes: Exchange[] = [];
      for (const [k, slot] of writePlan.entries()) {
        while (now() < BigInt(slot.due)) await realClock.sleep(1);
        const edit = planned[k];
        if (edit === undefined) throw new Error('missing planned edit');
        // Every scheduled edit is sent: a failure is recorded, never skipped.
        const outgoing = {
          body: JSON.stringify({
            ...edit.fields,
            expectedRevision: tokens.get(edit.entry) ?? null,
          }),
          actor: edit.actor,
        };
        const result = await send(
          server.baseUrl,
          slot,
          'measured',
          outgoing,
          realClock,
          request,
          windowEnd,
        );
        writes.push(result);
        if (editSucceeded(result)) {
          const saved = JSON.parse(result.responseBody ?? '') as {
            entry: { revision: number } | null;
          };
          tokens.set(edit.entry, saved.entry?.revision ?? null);
        }
      }
      return writes;
    };
    const [measured, writes] = await Promise.all([
      openLoop(measuredPlan, 'measured', reader('measured')),
      writer(),
    ]);
    delay.disable();
    const harnessCpu = process.cpuUsage(cpuBefore);
    const walAfter = fileSize(`${server.databasePath}-wal`);
    // A run that broke the server is still written down, without the history.
    let historyError: string | null = null;
    const apiHistory = await historyPages(server.baseUrl, Math.max(1, writes.length)).catch(
      (error: unknown) => {
        historyError = error instanceof Error ? error.message : 'history read failed';
        return [];
      },
    );
    const exitCode = await server.stop();

    const schedule = [...warmupPlan, ...measuredPlan, ...writePlan];
    const records = [...warmup, ...measured, ...writes];
    const final = readDatabase(server.databasePath, (db) => ({
      kind: 'final',
      history: db.prepare(HISTORY).all(),
      current: db.prepare(CURRENT).all(),
      requestCount: schedule.length,
      apiHistory,
      window: { start: String(windowStart), end: String(windowEnd) },
    }));
    const header = {
      kind: 'header',
      version: TRACE_VERSION,
      clock: TRACE_CLOCK,
      profile,
      manifestSha256: server.manifestSha256,
    };
    const lines = [
      header,
      initial,
      ...records.map(({ queued: _, ...record }) => record),
      final,
    ].map((record) => JSON.stringify(record));
    const tracePath = path.join(directory, 'trace.jsonl');
    writeFileSync(tracePath, `${lines.join('\n')}\n`);
    // The checker compares the bytes, so the original file is kept.
    copyFileSync(server.manifestPath, path.join(directory, 'manifest.json'));
    writeFileSync(path.join(directory, 'schedule.json'), JSON.stringify(schedule));

    const due = (r: Exchange) => BigInt(r.due);
    const serverLog = server.output().split('\n');
    const metrics = serverLog.find((line) => line.startsWith('metrics '));
    const settings = serverLog.find((line) => line.includes('database verified'));
    const run = {
      environment: env,
      run: {
        profile,
        edits,
        offeredRate: rate,
        warmupSeconds,
        warmupStart: String(warmupStart),
        windowSeconds: seconds,
        maxInFlight: MAX_IN_FLIGHT,
        maxQueued: MAX_QUEUED,
        deadlineMs: DEADLINE_MS,
        transport: 'HTTP/1.1 keep-alive on loopback, without TLS',
        client: `node:http agent, at most ${String(MAX_IN_FLIGHT + 1)} connections`,
        workloadSeed: WORKLOAD_SEED,
        fixtureSeed: manifest.identity.seed,
        editsPerSecond: edits ? 1 : 0,
        editTiming: 'one serial writer, at each half second of the window',
        query: 'one indexed decision read in one snapshot for each evaluation',
        logging: 'server request logging on; successful evaluations are not logged',
        explicitCheckpoints: 0,
        automaticCheckpoints: 'not observable through the driver',
        arguments: process.argv.slice(2).map((a) => (a.includes(path.sep) ? '<path>' : a)),
        processes: 'one server, one harness with its writer',
      },
      accounting: account(records, windowEnd),
      coverage: coverage(manifest, measured, writes, windowEnd),
      generator: {
        latenessMs: percentiles(measured.map((r) => ms(due(r), r.queued ?? due(r)))),
        queueingMs: percentiles(measured.map((r) => ms(r.queued ?? due(r), BigInt(r.start)))),
        eventLoopDelayP99Ms: Math.max(0, delay.percentile(99) / 1e6 - 10),
        cpuMs: {
          user: Math.round(harnessCpu.user / 1000),
          system: Math.round(harnessCpu.system / 1000),
        },
        rssBytes: process.memoryUsage().rss,
        /** Connections are reused: far fewer than requests (O25). */
        connectionsOpened: pool.opened(),
      },
      server: {
        exitCode,
        metrics:
          metrics === undefined ? null : (JSON.parse(metrics.slice('metrics '.length)) as object),
        database: settings === undefined ? null : withoutHost(settings),
      },
      writeLatencyMs: percentiles(
        writes.flatMap((w) => (w.end === null ? [] : [ms(BigInt(w.start), BigInt(w.end))])),
      ),
      // When edits actually went out, against when they were due.
      writeLatenessMs: percentiles(writes.map((w) => ms(due(w), BigInt(w.start)))),
      writesSentInDrain: writes.filter((w) => BigInt(w.start) >= windowEnd).length,
      walBytes: { before: walBefore, after: walAfter },
      historyError,
    };
    writeFileSync(path.join(directory, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
    return { directory, tracePath, run };
  } finally {
    pool.close();
    await server.dispose();
  }
}
