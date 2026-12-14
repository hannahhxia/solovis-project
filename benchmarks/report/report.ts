/** Judges a captured run from its files alone, and writes what it found. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readSeedManifest } from '../../tests/reference/manifest.ts';
import { checkTrace } from '../checker/check.ts';
import type { ScheduledRequest } from '../checker/schedule.ts';
import type { Exchange } from '../load/dispatch.ts';
import { ACTORS } from '../load/workload.ts';
import { captureEvidence } from './capture-evidence.ts';
import { judge, MINIMA, TARGETS, type RunFacts } from './judge.ts';

export function report(directory: string, { liveCapture = false } = {}) {
  const file = (name: string) => path.join(directory, name);
  const text = readFileSync(file('trace.jsonl'), 'utf8');
  const manifestText = readFileSync(file('manifest.json'), 'utf8');
  const schedule = JSON.parse(readFileSync(file('schedule.json'), 'utf8')) as ScheduledRequest[];
  const facts = JSON.parse(readFileSync(file('run.json'), 'utf8')) as RunFacts &
    Record<string, unknown>;
  const check = checkTrace(text, manifestText, { actors: [...ACTORS], schedule });

  const requests: Exchange[] = [];
  let historyPages = 0;
  let window = { start: 0n, end: 0n };
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const record = JSON.parse(line) as {
      kind: string;
      window?: { start: string; end: string };
      apiHistory?: unknown[];
    };
    if (record.kind === 'request') requests.push(record as unknown as Exchange);
    if (record.kind === 'final' && record.window !== undefined) {
      historyPages = Array.isArray(record.apiHistory) ? record.apiHistory.length : 0;
      window = { start: BigInt(record.window.start), end: BigInt(record.window.end) };
    }
  }
  const manifest = readSeedManifest(file('manifest.json'));
  const judgement = judge({
    facts,
    manifest,
    liveCapture,
    captureErrors: captureEvidence(facts, manifest, requests, window.start, historyPages, schedule),
    requests,
    window,
    check,
  });

  const findings: Record<string, number> = {};
  for (const { code } of check.findings) findings[code] = (findings[code] ?? 0) + 1;
  // What the capture noted comes first: the figures judged here replace its own.
  const full = {
    ...facts,
    ...judgement,
    targets: TARGETS,
    minima: MINIMA,
    checker: {
      verdict: check.verdict,
      counts: check.counts,
      findings,
      scheduleChecked: check.scheduleChecked,
      first: check.findings.slice(0, 20),
    },
  };
  // A later re-check makes no new claim, so it never replaces what the run reported.
  const name = !liveCapture && existsSync(file('report.json')) ? 'recheck' : 'report';
  writeFileSync(file(`${name}.json`), `${JSON.stringify(full, null, 2)}\n`);
  writeFileSync(file(`${name}.md`), summary(full));
  return full;
}

function summary(full: ReturnType<typeof judge> & { checker: { verdict: string } } & RunFacts) {
  const { performance, validity, correctness, accounting } = full;
  const row = (name: string, l: (typeof performance.latencyMs)['fromDue']) =>
    `| ${name} | ${[l.p50, l.p95, l.p99, l.max].map((v) => v?.toFixed(2) ?? '—').join(' | ')} |`;
  const list = (reasons: readonly string[]) =>
    reasons.length === 0 ? '' : reasons.map((reason) => `\n- ${reason}`).join('');
  return `# Benchmark run

**Result: exit ${String(full.exitCode)}, ${full.claim}.**

- Evidence: ${validity.valid ? 'valid' : 'INVALID'}${list(validity.reasons)}
- Correctness: ${correctness.correct ? 'no wrong answer or edit' : 'FAILED'} (checker: ${full.checker.verdict})${list(correctness.reasons)}
- Performance: ${performance.judged ? (performance.met === true ? 'targets met' : 'TARGETS MISSED') : 'not judged'}${list(performance.reasons)}

Offered ${String(full.run.offeredRate)} a second for ${String(full.run.windowSeconds)} s; achieved ${performance.evaluationsPerSecond.toFixed(2)}.
Measured reads: ${String(accounting.measured.successful)} of ${String(accounting.measured.scheduled)} successful. Edits: ${String(accounting.writes.succeeded)} of ${String(accounting.writes.scheduled)}.

| Latency (ms) | p50 | p95 | p99 | max |
|---|---|---|---|---|
${row('From dispatch', performance.latencyMs.fromDispatch)}
${row('From due time', performance.latencyMs.fromDue)}

## Where and how

\`\`\`json
${JSON.stringify({ environment: full.environment, run: full.run }, null, 2)}
\`\`\`

Database settings, server counters, generator figures, coverage and resource use are in
\`report.json\`.
`;
}
