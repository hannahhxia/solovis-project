/**
 * `npm run benchmark:checkpoint`: measure checkpoint cost under reads and write
 * the report. Exit 0 when every trial completed, 3 otherwise.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { experiment } from './experiment.ts';

try {
  const { values } = parseArgs({
    options: {
      trials: { type: 'string', default: '5' },
      out: { type: 'string', default: 'var/benchmark' },
    },
  });
  const trials = Number(values.trials);
  if (!Number.isSafeInteger(trials) || trials < 1) throw new Error('invalid number of trials');
  execFileSync('npm', ['run', 'build'], {
    cwd: new URL('../..', import.meta.url),
    stdio: ['ignore', 2, 2],
  });
  // About 1,000 pages, where the automatic checkpoint would run, and five times that.
  const result = await experiment({
    profile: 'acceptance',
    rate: 2050,
    seconds: 4,
    trials,
    edits: [240, 1200],
  });
  const directory = path.resolve(
    values.out,
    `checkpoint-${new Date().toISOString().replaceAll(':', '-')}`,
  );
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'report.json'), `${JSON.stringify(result, null, 2)}\n`);
  const cell = (value: number | null) => value?.toFixed(2) ?? '—';
  const rows = result.groups.map(
    (g) =>
      `| ${g.group} | ${String(g.trials)} | ${String(g.distinctPages.p50 ?? '—')} | ${cell(g.checkpointMs.p50)} | ${cell(g.checkpointMs.max)} | ` +
      `${cell(g.nearTrigger.p99)} | ${cell(g.nearTrigger.max)} | ${cell(g.wholeTrial.p99)} | ${String(g.failedReads)} |`,
  );
  const summary = `# Checkpoint cost

${result.complete ? 'Every trial completed.' : 'INCOMPLETE: a read or checkpoint failed.'} Times in milliseconds; read latency is from due time.

| Trials of | n | distinct pages | checkpoint p50 | checkpoint max | reads near p99 | reads near max | all reads p99 | failed |
|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}

What this does and does not show:

- The checkpoint is one synchronous call on the server's only thread, so its duration is the time
  nothing else is served. Event-loop delay is not sampled separately.
- It is requested between writes. An automatic checkpoint does the same work inside a commit, so
  that edit would also wait; no such edit is timed here.
- Compare a group with its control only where the difference exceeds the spread of single trials.
- The server runs the API from its TypeScript sources, with automatic checkpointing off.

\`\`\`json
${JSON.stringify({ environment: result.environment, options: result.options, settings: result.settings }, null, 2)}
\`\`\`
`;
  writeFileSync(path.join(directory, 'report.md'), summary);
  process.stdout.write(`${summary}\n${directory}\n`);
  process.exitCode = result.complete ? 0 : 3;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'experiment failed'}\n`);
  process.exitCode = 3;
}
