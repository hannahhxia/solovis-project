/**
 * `node benchmarks/checker/cli.ts <trace> --manifest <path> --schedule <path> [--actors a,b]`
 *
 * `--actors` lists the server's configured simulated identities; without it an
 * edit that carries one is rejected. `--diagnostic` replays a trace without the
 * independent arrival schedule, so it cannot show that nothing is missing and
 * is not acceptance evidence.
 *
 * Exit 0 pass, 1 correctness failure, 3 invalid or incomplete evidence (also
 * for any usage, file or checker error). Invalid evidence outranks failure (O23).
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { ScheduledRequest } from './schedule.ts';
import { checkTrace } from './check.ts';

const SHOWN = 20;
const EXIT = { pass: 0, 'correctness-failure': 1, 'invalid-evidence': 3 } as const;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      manifest: { type: 'string' },
      actors: { type: 'string' },
      schedule: { type: 'string' },
      diagnostic: { type: 'boolean', default: false },
    },
  });
  const [trace, ...rest] = positionals;
  if (
    trace === undefined ||
    rest.length > 0 ||
    values.manifest === undefined ||
    (values.schedule === undefined && !values.diagnostic)
  ) {
    throw new Error(
      'usage: cli.ts <trace> --manifest <path> (--schedule path | --diagnostic) [--actors a,b]',
    );
  }
  const report = checkTrace(readFileSync(trace, 'utf8'), readFileSync(values.manifest, 'utf8'), {
    actors: values.actors === undefined ? [] : values.actors.split(','),
    schedule:
      values.schedule === undefined
        ? undefined
        : (JSON.parse(readFileSync(values.schedule, 'utf8')) as ScheduledRequest[]),
  });
  const byCode: Record<string, number> = {};
  for (const { code } of report.findings) byCode[code] = (byCode[code] ?? 0) + 1;
  const { verdict, scheduleChecked, counts } = report;
  console.log(JSON.stringify({ verdict, scheduleChecked, counts, findings: byCode }));
  for (const finding of report.findings.slice(0, SHOWN)) {
    console.log(`${finding.kind} ${finding.code}: ${finding.message}`);
  }
  if (report.findings.length > SHOWN) {
    console.log(`... ${String(report.findings.length - SHOWN)} more`);
  }
  process.exitCode = EXIT[report.verdict];
} catch (error) {
  console.error(error instanceof Error ? error.message : 'checker error');
  process.exitCode = EXIT['invalid-evidence'];
}
