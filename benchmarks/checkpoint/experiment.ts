/**
 * What one checkpoint of an accumulated WAL costs the reads around it (O25,
 * M5-T06), measured apart from the acceptance run. Each trial empties the WAL,
 * makes real edits over HTTP, then offers open-loop reads and checkpoints half
 * way through. Control trials do the same without the checkpoint.
 *
 * A checkpoint writes each changed page once, however often it changed, so two
 * patterns are measured: edits to one row, as the benchmark's writer makes, and
 * edits spread over many accounts, which change many pages.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch } from '../../tests/support/launcher.ts';
import { readSeedManifest } from '../../tests/reference/manifest.ts';
import { environment } from '../load/capture.ts';
import { MAX_IN_FLIGHT, ms, NOTHING, openLoop, realClock, send } from '../load/dispatch.ts';
import type { Exchange } from '../load/dispatch.ts';
import { percentiles } from '../load/percentiles.ts';
import { planReads } from '../load/plan.ts';
import { connectionPool } from '../load/pool.ts';
import { createWorkload } from '../load/workload.ts';
import type { Checkpointed, Command } from './server.ts';

/** Reads due from just before the trigger until this long after it are compared. */
export const NEAR_MS = { before: 5, after: 50 };

export interface ExperimentOptions {
  readonly profile: 'demo' | 'acceptance';
  readonly rate: number;
  /** How long reads are offered in each trial. */
  readonly seconds: number;
  readonly trials: number;
  /** Edits accumulated in the WAL before the reads, one group for each. */
  readonly edits: readonly number[];
  readonly fromSource?: boolean;
}

export type Pattern = 'one row' | 'spread';

export interface Trial {
  readonly pattern: Pattern;
  readonly edits: number;
  readonly checkpoint: boolean;
  readonly walBytes: number;
  /** Different database pages in the WAL, which is what a checkpoint writes. */
  readonly distinctPages: number;
  readonly pages: Checkpointed['result'];
  readonly checkpointMs: number | null;
  readonly reads: number;
  readonly failed: number;
  /** Latency from due time, in milliseconds. */
  readonly near: readonly number[];
  readonly all: readonly number[];
}

/** Page numbers in an emptied and refilled WAL: a 32-byte header, then 24 bytes before each page. */
export function walPages(file: string): number {
  const wal = readFileSync(file);
  if (wal.length < 32) return 0;
  const frame = 24 + wal.readUInt32BE(8);
  const pages = new Set<number>();
  for (let at = 32; at + frame <= wal.length; at += frame) pages.add(wal.readUInt32BE(at));
  return pages.size;
}

export function summarize(trials: readonly Trial[]) {
  const groups = new Map<string, Trial[]>();
  for (const trial of trials) {
    const key = `${String(trial.edits)} ${trial.pattern} edits, ${trial.checkpoint ? 'checkpoint' : 'no checkpoint'}`;
    groups.set(key, [...(groups.get(key) ?? []), trial]);
  }
  return [...groups].map(([group, members]) => ({
    group,
    trials: members.length,
    walBytes: percentiles(members.map((t) => t.walBytes)),
    distinctPages: percentiles(members.map((t) => t.distinctPages)),
    checkpointMs: percentiles(members.flatMap((t) => t.checkpointMs ?? [])),
    nearTrigger: percentiles(members.flatMap((t) => t.near)),
    wholeTrial: percentiles(members.flatMap((t) => t.all)),
    failedReads: members.reduce((sum, t) => sum + t.failed, 0),
  }));
}

async function probe(databasePath: string) {
  const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  const child = spawn(
    process.execPath,
    [
      '--conditions=source',
      '--import',
      file('../../tests/support/ts-resolve.mjs'),
      file('server.ts'),
      databasePath,
    ],
    { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] },
  );
  // Drained so that logging never blocks the server; the end is kept for errors.
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk: Buffer) => (output = (output + chunk.toString()).slice(-4_000)));
  }
  const exited = once(child, 'close');
  const message = async <T>() => {
    const [received] = (await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(30_000) }),
      exited.then(() => {
        throw new Error(`the probe server stopped: ${output}`);
      }),
    ])) as [T];
    return received;
  };
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const kill = setTimeout(() => child.kill('SIGKILL'), 2_000);
    await exited;
    clearTimeout(kill);
  };
  const { ready, settings } = await message<{ ready: string; settings: object }>();
  return {
    base: ready,
    settings,
    stop,
    async command(command: Command) {
      const reply = message<Checkpointed>();
      child.send(command);
      return reply;
    },
  };
}

export async function experiment(options: ExperimentOptions) {
  const { profile, rate, seconds, trials, fromSource = false } = options;
  const env = environment();
  const seeded = await launch({ profile, fromSource });
  const pool = connectionPool(MAX_IN_FLIGHT + 1);
  try {
    await seeded.stop();
    const manifest = readSeedManifest(seeded.manifestPath);
    const workload = createWorkload(manifest);
    const server = await probe(seeded.databasePath);
    try {
      // The plan grant the benchmark's writer edits, at its seeded revision.
      const [entry] = workload.seededTokens.keys();
      let token = 0;
      const save = async (url: string, body: object) => {
        const response = await pool.request(server.base + url, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(5_000),
        });
        const saved = (await response.json()) as { changed?: boolean; policyRevision: number };
        if (![200, 201].includes(response.status) || saved.changed !== true) {
          throw new Error(`an edit was not saved: ${JSON.stringify(saved)}`);
        }
        return saved.policyRevision;
      };
      // New overrides for accounts far apart, each used once. The stride is a
      // prime that shares no factor with either dataset's account count.
      const overridden = new Set(manifest.overrides.map(([account, key]) => `${account} ${key}`));
      let next = 0;
      const unused = (): string => {
        for (;;) {
          const k = next++;
          const account = manifest.accounts[(k * 7_919) % manifest.accounts.length]?.[0];
          const key = manifest.capabilities[Math.floor(k / manifest.accounts.length)]?.key;
          if (account === undefined || key === undefined) throw new Error('no unused account left');
          if (!overridden.has(`${account} ${key}`)) {
            return `/v1/accounts/${account}/overrides/${key}`;
          }
        }
      };
      let changed = 0;
      const edit: Record<Pattern, () => Promise<unknown>> = {
        'one row': async () => {
          token = await save(String(entry), {
            value: 1_001 + (changed++ % 2),
            expectedRevision: token,
          });
        },
        spread: () => save(unused(), { effect: 'revoke', expectedRevision: null }),
      };
      const offer = async (count: number, start: bigint) =>
        openLoop(planReads(workload, count, 0, start, rate), 'measured', (planned) =>
          send(server.base, planned, 'measured', NOTHING, realClock, pool.request),
        );
      const failed = (reads: readonly Exchange[]) =>
        reads.filter((r) => r.status !== 200 || r.failure !== undefined).length;

      const results: Trial[] = [];
      const warmup = await offer(rate * seconds, process.hrtime.bigint() + 500_000_000n);
      if (failed(warmup) > 0) throw new Error('warm-up reads failed');
      // Interleaved, so that drift over the experiment falls on every group alike.
      for (let trial = 0; trial < trials; trial += 1) {
        for (const [pattern, edits] of (['one row', 'spread'] as const).flatMap((p) =>
          options.edits.map((n) => [p, n] as const),
        )) {
          for (const checkpoint of [true, false]) {
            await server.command('truncate');
            for (let k = 0; k < edits; k += 1) await edit[pattern]();
            const wal = `${seeded.databasePath}-wal`;
            const [walBytes, distinctPages] = [statSync(wal).size, walPages(wal)];
            const start = process.hrtime.bigint() + 500_000_000n;
            const reading = offer(rate * seconds, start);
            const trigger = start + BigInt(seconds) * 500_000_000n;
            while (process.hrtime.bigint() < trigger) await realClock.sleep(1);
            const done = await server.command(checkpoint ? 'passive' : 'none');
            const reads = await reading;
            const at = BigInt(done.start);
            const near = reads.filter(
              (r) =>
                ms(at, BigInt(r.due)) >= -NEAR_MS.before && ms(at, BigInt(r.due)) <= NEAR_MS.after,
            );
            if (near.length === 0) throw new Error('no read was due around the checkpoint');
            const latency = (r: Exchange) => ms(BigInt(r.due), BigInt(r.end ?? r.due));
            const answered = (list: readonly Exchange[]) =>
              list.filter((r) => r.end !== null).map(latency);
            results.push({
              pattern,
              edits,
              checkpoint,
              walBytes,
              distinctPages,
              pages: done.result,
              checkpointMs: checkpoint ? ms(at, BigInt(done.end)) : null,
              reads: reads.length,
              failed: failed(reads),
              near: answered(near),
              all: answered(reads),
            });
          }
        }
      }
      const incomplete = results.filter(
        (t) =>
          t.failed > 0 ||
          (t.checkpoint &&
            (t.pages === null ||
              t.pages.busy !== 0 ||
              t.pages.log === 0 ||
              t.pages.checkpointed !== t.pages.log)),
      );
      return {
        complete: incomplete.length === 0,
        environment: env,
        options: { profile, rate, seconds, trials, edits: options.edits, nearTriggerMs: NEAR_MS },
        settings: server.settings,
        groups: summarize(results),
        trials: results.map(({ near, all, ...trial }) => ({
          ...trial,
          nearTrigger: percentiles(near),
          wholeTrial: percentiles(all),
        })),
      };
    } finally {
      await server.stop();
    }
  } finally {
    pool.close();
    await seeded.dispose();
  }
}
