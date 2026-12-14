/**
 * Judges one captured run (D7 and its amendment, D18 O23, O25). Three separate
 * questions: is the evidence valid, was every answer correct, and were the
 * targets met. Exit code: 3 invalid evidence, else 1 wrong, else 2 too slow,
 * else 0. Targets and minima are the approved ones and are not options.
 */
import { account, outcomeOf } from '../load/accounting.ts';
import { coverage } from '../load/coverage.ts';
import { ms, type Exchange } from '../load/dispatch.ts';
import { percentiles } from '../load/percentiles.ts';
import type { SeedManifest } from '../../tests/reference/manifest.ts';

export const TARGETS = { perSecond: 2000, p50: 5, p95: 10, p99: 20 } as const;
export const ACCEPTANCE = { rate: 2050, warmupSeconds: 10, windowSeconds: 60 } as const;
export const MINIMA = { beforeAndAfter: 50, overlapReads: 10, overlapEdits: 3, combination: 10 };
export const GENERATOR_BOUND_MS = 5;

export interface RunFacts {
  readonly environment: { readonly uncommittedChanges: boolean };
  readonly run: {
    readonly profile: string;
    readonly edits: boolean;
    readonly offeredRate: number;
    readonly warmupSeconds: number;
    readonly warmupStart?: string;
    readonly windowSeconds: number;
  };
  readonly generator: {
    readonly latenessMs: { readonly p99: number | null };
    readonly eventLoopDelayP99Ms: number;
  };
  readonly server: { readonly exitCode: number | null; readonly metrics: object | null };
}

export interface CheckResult {
  readonly verdict: 'pass' | 'correctness-failure' | 'invalid-evidence';
  readonly findings: readonly { readonly kind: 'correctness' | 'evidence' }[];
}

export interface Evidence {
  readonly facts: RunFacts;
  readonly manifest: SeedManifest;
  readonly requests: readonly Exchange[];
  readonly window: { readonly start: bigint; readonly end: bigint };
  readonly check: CheckResult;
  readonly liveCapture?: boolean;
  readonly captureErrors?: readonly string[];
}

const COMBINATIONS = ['boolean', 'integer', 'enum'].flatMap((type) =>
  ['plan/allowed', 'override/allowed', 'override/denied', 'default/denied'].map(
    (decision) => `${type}/${decision}`,
  ),
);

export function coverageShortfalls(found: ReturnType<typeof coverage>, edits: number): string[] {
  const short: string[] = [];
  const thin = found.perEdit.filter(
    (e) => e.before < MINIMA.beforeAndAfter || e.after < MINIMA.beforeAndAfter,
  );
  if (found.perEdit.length !== edits || thin.length > 0) {
    short.push(`${String(thin.length)} edits lack affected reads before or after`);
  }
  for (const [name, kind] of [
    ['plan', found.plan],
    ['override', found.override],
  ] as const) {
    if (
      kind.readsOverlapping < MINIMA.overlapReads ||
      kind.editsWithOverlap < MINIMA.overlapEdits
    ) {
      short.push(`too little overlap with ${name} edits`);
    }
  }
  const rare = COMBINATIONS.filter((c) => (found.decisionMix[c] ?? 0) < MINIMA.combination);
  if (rare.length > 0) short.push(`too few reads of ${rare.join(', ')}`);
  return short;
}

/** What a run may say of itself: R2 only for a live acceptance run that passed. */
export function claimFor(exitCode: number, acceptance: boolean, timed: boolean, live: boolean) {
  if (exitCode !== 0) return 'no claim';
  if (acceptance) {
    return live
      ? 'meets R2 on this machine and workload'
      : 'saved evidence rechecks passed; no new R2 claim';
  }
  return timed
    ? 'meets the targets; not the acceptance run, so no R2 claim'
    : 'correct at a low rate; no throughput or latency claim';
}

export function judge({
  facts,
  manifest,
  requests,
  window,
  check,
  liveCapture,
  captureErrors,
}: Evidence) {
  const { run } = facts;
  const measured = requests.filter((r) => r.method === 'GET' && r.phase === 'measured');
  const writes = requests.filter((r) => r.method !== 'GET');
  const totals = account(requests, window.end);
  const seconds = Number(window.end - window.start) / 1e9;

  // An arrival with no answer counts as infinitely slow rather than being left out.
  const latency = (from: (r: Exchange) => string) =>
    percentiles(
      measured.map((r) => (r.end === null ? Infinity : ms(BigInt(from(r)), BigInt(r.end)))),
    );
  const fromDispatch = latency((r) => r.start);
  const fromDue = latency((r) => r.due);
  const perSecond = totals.measured.inWindow / seconds;

  const isAcceptance =
    run.profile === 'acceptance' &&
    run.edits &&
    run.offeredRate === ACCEPTANCE.rate &&
    run.warmupSeconds === ACCEPTANCE.warmupSeconds &&
    run.windowSeconds === ACCEPTANCE.windowSeconds;
  const found = coverage(manifest, measured, writes, window.end);

  const invalid = [...(captureErrors ?? [])];
  if (check.verdict === 'invalid-evidence') invalid.push('the checker could not verify the trace');
  const expected = {
    warmup: run.offeredRate * run.warmupSeconds,
    measured: run.offeredRate * run.windowSeconds,
    writes: run.edits ? run.windowSeconds : 0,
  };
  for (const [name, wanted] of Object.entries(expected)) {
    const got = totals[name as keyof typeof expected].scheduled;
    if (got !== wanted) invalid.push(`${name}: ${String(got)} arrivals, ${String(wanted)} planned`);
  }
  if (seconds !== run.windowSeconds) invalid.push('the window differs from the one planned');
  if ((facts.generator.latenessMs.p99 ?? Infinity) > GENERATOR_BOUND_MS) {
    invalid.push('the load generator fell behind its own schedule');
  }
  if (facts.generator.eventLoopDelayP99Ms > GENERATOR_BOUND_MS) {
    invalid.push('the load generator stalled');
  }
  if (facts.server.exitCode !== 0 || facts.server.metrics === null) {
    invalid.push('the server did not stop cleanly with its counters');
  }
  // The fixed minima are for the acceptance run (D7 amendment). Every other run
  // with edits must still have read across both kinds of them (O23).
  const unseen = [found.plan, found.override].some((kind) => !(kind.readsOverlapping > 0));
  const timed = run.offeredRate >= TARGETS.perSecond;
  if (isAcceptance) invalid.push(...coverageShortfalls(found, expected.writes));
  else if (run.edits && unseen) invalid.push('no read overlapped one kind of edit');
  if (isAcceptance && facts.environment.uncommittedChanges) {
    invalid.push('uncommitted changes: the run cannot be tied to a commit');
  }

  const wrong: string[] = [];
  // A wrong answer is reported as one even when the evidence is also incomplete.
  if (
    check.verdict === 'correctness-failure' ||
    check.findings.some((finding) => finding.kind === 'correctness')
  ) {
    wrong.push('the checker rejected an answer or edit');
  }
  const answeredWrongly = requests.filter((r) =>
    ['status', 'malformed', 'transport'].includes(outcomeOf(r)),
  ).length;
  if (answeredWrongly > 0) {
    invalid.push(`${String(answeredWrongly)} unexpected failures`);
    wrong.push(`${String(answeredWrongly)} unexpected failures`);
  }
  if (writes.some((write) => BigInt(write.start) >= window.end)) {
    invalid.push('an edit missed the measured dispatch window');
  }
  if (totals.writes.succeeded !== totals.writes.scheduled) wrong.push('not every edit succeeded');

  const slow: string[] = [];
  const missed = requests.filter((r) =>
    ['queueFull', 'deadline', 'late'].includes(outcomeOf(r)),
  ).length;
  if (missed > 0) slow.push(`${String(missed)} arrivals refused or past two seconds`);
  // A run below the target rate checks correctness only and claims nothing about speed.
  if (timed) {
    if (perSecond < TARGETS.perSecond) slow.push(`${perSecond.toFixed(1)} evaluations a second`);
    for (const [name, found] of [
      ['from dispatch', fromDispatch],
      ['from due time', fromDue],
    ] as const) {
      for (const level of ['p50', 'p95', 'p99'] as const) {
        const value = found[level] ?? Infinity;
        if (value > TARGETS[level]) slow.push(`${level} ${name} ${value.toFixed(2)} ms`);
      }
    }
  }

  const exitCode = invalid.length > 0 ? 3 : wrong.length > 0 ? 1 : slow.length > 0 ? 2 : 0;
  const claim = claimFor(exitCode, isAcceptance, timed, liveCapture === true);
  return {
    exitCode,
    claim,
    acceptanceRun: isAcceptance,
    validity: { valid: invalid.length === 0, reasons: invalid },
    correctness: { correct: wrong.length === 0, reasons: wrong },
    performance: {
      judged: timed,
      met: timed ? slow.length === 0 : null,
      reasons: slow,
      evaluationsPerSecond: perSecond,
      latencyMs: { fromDispatch, fromDue },
    },
    accounting: totals,
    coverage: found,
  };
}
