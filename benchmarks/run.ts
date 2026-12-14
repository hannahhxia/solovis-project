/**
 * `npm run benchmark`: capture one run, check every answer, judge it.
 *
 *   npm run benchmark                     the acceptance run (about two minutes)
 *   npm run benchmark -- --rate 200       correctness only, no speed claim
 *   node benchmarks/run.ts --judge <dir>  judge an earlier capture again
 *
 * Exit 0 pass, 2 targets missed, 1 wrong answer or edit, 3 invalid evidence
 * (also any usage or harness error).
 */
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { capture } from './load/capture.ts';
import { ACCEPTANCE } from './report/judge.ts';
import { report } from './report/report.ts';

try {
  const { values } = parseArgs({
    options: {
      profile: { type: 'string', default: 'acceptance' },
      edits: { type: 'string', default: 'on' },
      rate: { type: 'string', default: String(ACCEPTANCE.rate) },
      warmup: { type: 'string', default: String(ACCEPTANCE.warmupSeconds) },
      duration: { type: 'string', default: String(ACCEPTANCE.windowSeconds) },
      out: { type: 'string', default: 'var/benchmark' },
      judge: { type: 'string' },
    },
  });
  let directory = values.judge;
  if (directory === undefined) {
    const { profile, edits } = values;
    const [rate, warmupSeconds, seconds] = [values.rate, values.warmup, values.duration].map(
      Number,
    ) as [number, number, number];
    const whole = (n: number, least: number) => Number.isSafeInteger(n) && n >= least;
    if (
      (profile !== 'demo' && profile !== 'acceptance') ||
      (edits !== 'on' && edits !== 'off') ||
      !whole(rate, 1) ||
      !whole(warmupSeconds, 0) ||
      !whole(seconds, 1) ||
      !whole(rate * seconds, 1)
    ) {
      throw new Error('invalid profile, edit mode, rate, warm-up or duration');
    }
    // The server measured is always built from the sources whose commit is recorded.
    // Its output goes to stderr, so that stdout stays the report's JSON.
    execFileSync('npm', ['run', 'build'], {
      cwd: new URL('..', import.meta.url),
      stdio: ['ignore', 2, 2],
    });
    ({ directory } = await capture({
      profile,
      edits: edits === 'on',
      rate,
      warmupSeconds,
      seconds,
      out: values.out,
    }));
  }
  const result = report(directory);
  const { exitCode, claim, validity, correctness, performance } = result;
  process.stdout.write(
    `${JSON.stringify({ exitCode, claim, validity, correctness, performance, directory }, null, 2)}\n`,
  );
  process.exitCode = exitCode;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'benchmark error'}\n`);
  process.exitCode = 3;
}
