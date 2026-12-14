/**
 * What one checkpoint of an accumulated WAL costs the reads around it (O25,
 * M5-T06), measured apart from the acceptance run. Each trial empties the WAL,
 * makes real edits over HTTP, then offers open-loop reads and checkpoints half
 * way through. Control trials do the same without the checkpoint.
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { statSync } from 'node:fs';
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

export interface Trial {
  readonly edits: number;
  readonly checkpoint: boolean;
  readonly walBytes: number;
  readonly pages: Checkpointed['result'];
  readonly checkpointMs: number | null;
  readonly reads: number;
  readonly failed: number;
  /** Latency from due time, in milliseconds. */
  readonly near: readonly number[];
  readonly all: readonly number[];
}

export function summarize(trials: readonly Trial[]) {
  const groups = new Map<string, Trial[]>();
  for (const trial of trials) {
    const key = `${String(trial.edits)} edits, ${trial.checkpoint ? 'checkpoint' : 'no checkpoint'}`;
    groups.set(key, [...(groups.get(key) ?? []), trial]);
  }
  return [...groups].map(([group, members]) => ({
    group,
    trials: members.length,
    walBytes: percentiles(members.map((t) => t.walBytes)),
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
      const edit = async (k: number) => {
        const response = await pool.request(server.base + String(entry), {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ value: 1_001 + (k % 2), expectedRevision: token }),
          signal: AbortSignal.timeout(5_000),
        });
        const saved = (await response.json()) as { changed?: boolean; policyRevision: number };
        if (response.status !== 200 || saved.changed !== true) {
          throw new Error(`an edit was not saved: ${JSON.stringify(saved)}`);
        }
        token = saved.policyRevision;
      };
      const offer = async (count: number, start: bigint) =>
        openLoop(planReads(workload, count, 0, start, rate), 'measured', (planned) =>
          send(server.base, planned, 'measured', NOTHING, realClock, pool.request),
        );
      const failed = (reads: readonly Exchange[]) =>
        reads.filter((r) => r.status !== 200 || r.failure !== undefined).length;

      const results: Trial[] = [];
      let edited = 0;
      const warmup = await offer(rate * seconds, process.hrtime.bigint() + 500_000_000n);
      if (failed(warmup) > 0) throw new Error('warm-up reads failed');
      // Interleaved, so that drift over the experiment falls on every group alike.
      for (let trial = 0; trial < trials; trial += 1) {
        for (const edits of options.edits) {
          for (const checkpoint of [true, false]) {
            await server.command('truncate');
            for (let k = 0; k < edits; k += 1) await edit((edited += 1));
            const walBytes = statSync(`${seeded.databasePath}-wal`).size;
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
              edits,
              checkpoint,
              walBytes,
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
