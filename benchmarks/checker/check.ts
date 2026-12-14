/**
 * Offline trace checker (M5-T03, M5-T04; D5, D6, D13, D18 O26), written from
 * the design and the independent model in `tests/reference`, never from
 * production code.
 *
 * Every request is checked; there is no sampling. One model instance is
 * advanced through the writes in writer order, and each read is evaluated when
 * the model reaches the revision the read reported, so state is never copied.
 *
 * Real-time rule: A precedes B only if `A.end < B.start`. Equal stamps do not
 * establish an order in legacy traces. New captures carry the actual event
 * sequence for ties.
 *
 * Why the three bounds on a read's revision are enough here. Writes are
 * serialized, so their order, and the state after each, is known. A read whose
 * body equals that state can be placed just after the write of its revision.
 * The lower bound (writes acknowledged before the read was invoked) keeps it
 * after every write that preceded it, the upper bound (writes invoked before it
 * completed) keeps it before every write that followed it, and not going back
 * behind an earlier completed read keeps reads in order among themselves, with
 * reads of one revision ordered by invocation. So a passing trace has a legal
 * linearization.
 *
 * Scope: that is a statement about the requests in this one finite trace, with
 * one serialized writer and every write's outcome known. It is not a proof
 * about other schedules, and not a linearizability checker for concurrent
 * writers or ambiguous outcomes: a write whose effect is unknown makes the
 * evidence invalid and leaves every later read unchecked.
 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { SubjectKind } from '@solovis/shared';
import { checkFinalState, checkInitialState } from './history.ts';
import { hasKeys, isRecord, parseExact } from './json.ts';
import { ReferenceModel } from '../../tests/reference/model.ts';
import type { Edit, EditResult, ExpectedHistory } from '../../tests/reference/model.ts';
import { parseSeedManifest } from '../../tests/reference/manifest.ts';
import type { SeedManifest } from '../../tests/reference/manifest.ts';
import { TRACE_CLOCK, TRACE_VERSION } from './trace.ts';
import { scheduleMismatch, type ScheduledRequest } from './schedule.ts';
import type { TraceFailure, TraceFinal, TraceInitial, TracePhase, TraceRequest } from './trace.ts';

/** Codes that make the evidence unusable; every other code is a correctness failure. */
const EVIDENCE_CODES = [
  'trace',
  'clock',
  'manifest',
  'missing-records',
  'dropped-response',
  'server-error',
  'unsupported-request',
  'writer-not-serialized',
  'phase',
  'unchecked',
] as const;
type CorrectnessCode =
  | 'stale'
  | 'future'
  | 'unknown-revision'
  | 'regression'
  | 'read-mismatch'
  | 'read-shape'
  | 'leak'
  | 'status-mismatch'
  | 'error-shape'
  | 'write-mismatch'
  | 'history-order'
  | 'history-missing'
  | 'history-extra'
  | 'history-mismatch'
  | 'history-page'
  | 'invariant'
  | 'cache-control'
  | 'seed-mismatch'
  | 'final-state-mismatch';
export type FindingCode = CorrectnessCode | (typeof EVIDENCE_CODES)[number];

export interface Finding {
  readonly kind: 'correctness' | 'evidence';
  readonly code: FindingCode;
  readonly message: string;
}

export interface Report {
  readonly verdict: 'pass' | 'correctness-failure' | 'invalid-evidence';
  readonly findings: readonly Finding[];
  /** Whether the requests were held to an independent arrival schedule. */
  readonly scheduleChecked: boolean;
  readonly counts: {
    reads: number;
    writes: number;
    checkedReads: number;
    checkedWrites: number;
    unchecked: number;
    /** Reads whose interval overlaps a write's. */
    overlappingReads: number;
    /** Writes acknowledged as policy changes. */
    changes: number;
  };
}

export interface CheckOptions {
  readonly schedule?: readonly ScheduledRequest[] | undefined;
  /** The configured simulated actors. Default: no actors are configured. */
  readonly actors?: readonly string[];
}

interface Timed {
  readonly raw: TraceRequest;
  readonly start: bigint;
  /** `null` when there is no usable response. */
  readonly end: bigint | null;
}

interface Read extends Timed {
  readonly accountId: string;
  readonly capabilityKey: string;
}

interface PendingRead {
  readonly read: Read;
  readonly end: bigint;
  readonly body: unknown;
  readonly revision: number;
}

interface WritePoint {
  readonly start: bigint;
  readonly end: bigint;
  /** Model revision after this write. */
  readonly revision: number;
}

interface Target {
  readonly subjectKind: SubjectKind;
  readonly subjectId: string;
  readonly capabilityKey: string;
}

export type Flag = (code: FindingCode, message: string) => void;

const EVALUATION = /^\/v1\/accounts\/([^/?]+)\/entitlements\/([^/?]+)$/;
const PLAN_GRANT = /^\/v1\/plans\/([^/?]+)\/grants\/([^/?]+)$/;
const OVERRIDE = /^\/v1\/accounts\/([^/?]+)\/overrides\/([^/?]+)$/;
const REMOVE = '/remove';
const STAMP = /^(0|[1-9][0-9]*)$/;
/** Shorter reasons could match an error message by chance. */
const SHORTEST_SEARCHED_REASON = 8;

function leaks(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return Object.entries(value).some(
    ([key, item]) => key === 'actor' || key === 'reason' || leaks(item),
  );
}

/** The D14 error envelope; mutation errors also say `not_committed`. */
function isError(body: unknown, code: string, mutation: boolean, currentEntry?: unknown): boolean {
  if (!hasKeys(body, 'error')) return false;
  const error = body['error'];
  if (!hasKeys(error, 'code', 'message', 'details') || error['code'] !== code) return false;
  const { message, details } = error;
  if (typeof message !== 'string' || message === '') return false;
  const keys = mutation ? ['outcome'] : [];
  if (code === 'validation_failed') keys.push('issues');
  if (currentEntry !== undefined) keys.push('currentEntry');
  if (!hasKeys(details, ...keys)) return false;
  if (mutation && details['outcome'] !== 'not_committed') return false;
  if (currentEntry !== undefined && !isDeepStrictEqual(details['currentEntry'], currentEntry)) {
    return false;
  }
  if (code !== 'validation_failed') return true;
  const issues = details['issues'];
  return (
    Array.isArray(issues) &&
    issues.length > 0 &&
    issues.every(
      (issue: unknown) =>
        hasKeys(issue, 'path', 'message') &&
        typeof issue['path'] === 'string' &&
        typeof issue['message'] === 'string',
    )
  );
}

// ---------------------------------------------------------------------------
// Trace structure
// ---------------------------------------------------------------------------

interface Trace {
  readonly initial: TraceInitial;
  readonly requests: readonly Timed[];
  readonly final: TraceFinal;
}

const PHASES: readonly unknown[] = ['warmup', 'measured'] satisfies TracePhase[];
const METHODS: readonly unknown[] = ['GET', 'PUT', 'POST'] satisfies TraceRequest['method'][];
const FAILURES: readonly unknown[] = [
  'queue-full',
  'deadline',
  'transport',
  'malformed',
] satisfies TraceFailure[];

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isStamp(value: unknown): value is string {
  return typeof value === 'string' && STAMP.test(value);
}

/** One request record, or the finding code that rejects it. */
function request(record: Record<string, unknown>): Timed | 'trace' | 'clock' {
  const { seq, phase, method, path, actor, requestBody, start, end, status } = record;
  const { responseBody, cacheControl, failure } = record;
  if (
    !Number.isSafeInteger(seq) ||
    !PHASES.includes(phase) ||
    !METHODS.includes(method) ||
    typeof path !== 'string' ||
    !isNullableString(actor) ||
    !isNullableString(requestBody) ||
    !isNullableString(responseBody) ||
    !isNullableString(cacheControl) ||
    !(status === null || Number.isSafeInteger(status))
  ) {
    return 'trace';
  }
  // A response is usable unless the record says why not.
  if (
    failure === undefined
      ? end === null || status === null || responseBody === null
      : !FAILURES.includes(failure)
  ) {
    return 'trace';
  }
  if (!isStamp(start) || !(end === null || isStamp(end))) return 'clock';
  if (end !== null && BigInt(end) < BigInt(start)) return 'clock';
  return {
    raw: record as unknown as TraceRequest,
    start: BigInt(start),
    end: failure === undefined && end !== null ? BigInt(end) : null,
  };
}

function isRows(value: unknown): boolean {
  return Array.isArray(value) && value.every(isRecord);
}

/** `null` after reporting why the trace cannot be checked at all. */
function readTrace(text: string, manifestSha256: string, report: Flag): Trace | null {
  const requests: Timed[] = [];
  const seen = new Set<number>();
  let header = false;
  let initial: TraceInitial | null = null;
  let final: TraceFinal | null = null;
  const lines = text.split('\n').filter((line) => line !== '');
  for (const [index, line] of lines.entries()) {
    const fail = (code: FindingCode, message: string) => {
      report(code, `line ${String(index + 1)}: ${message}`);
      return null;
    };
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      return fail('trace', 'not JSON');
    }
    if (!isRecord(record)) return fail('trace', 'not an object');
    if (final !== null) return fail('trace', 'record after the final record');
    if (!header) {
      if (record['kind'] !== 'header' || record['version'] !== TRACE_VERSION) {
        return fail('trace', `the first record must be a version ${String(TRACE_VERSION)} header`);
      }
      if (!isDeepStrictEqual(record['clock'], TRACE_CLOCK)) {
        return fail('clock', 'clock declaration is missing or not process.hrtime.bigint ns');
      }
      if (record['manifestSha256'] !== manifestSha256) {
        return fail('manifest', 'trace was captured against a different manifest');
      }
      header = true;
    } else if (initial === null) {
      if (record['kind'] !== 'initial' || !isRows(record['current'])) {
        return fail('trace', 'the second record must be the initial state');
      }
      initial = record as unknown as TraceInitial;
    } else if (record['kind'] === 'request') {
      const timed = request(record);
      if (typeof timed === 'string') return fail(timed, 'malformed request record or timestamps');
      if (seen.has(timed.raw.seq)) return fail('trace', `duplicate seq ${String(timed.raw.seq)}`);
      seen.add(timed.raw.seq);
      requests.push(timed);
    } else if (record['kind'] === 'final') {
      const { history, current, apiHistory, window } = record;
      if (!isRows(history) || !isRows(current) || !Array.isArray(apiHistory)) {
        return fail('trace', 'the final record needs history, current and apiHistory arrays');
      }
      if (
        !isRecord(window) ||
        !isStamp(window['start']) ||
        !isStamp(window['end']) ||
        BigInt(window['end']) <= BigInt(window['start'])
      ) {
        return fail('clock', 'the measured window is missing or not an interval');
      }
      final = record as unknown as TraceFinal;
    } else {
      return fail('trace', 'unexpected record kind or second header');
    }
  }
  if (initial === null || final === null) {
    report('missing-records', 'header, initial or final record is missing (truncated trace?)');
    return null;
  }
  if (final.requestCount !== requests.length) {
    report(
      'missing-records',
      `final record declares requestCount ${String(final.requestCount ?? 'nothing')}, trace has ${String(requests.length)} requests`,
    );
  }
  if (requests.length === 0) report('missing-records', 'the trace has no requests');
  return { initial, requests, final };
}

/** Warm-up is reads only and drained before the window; nothing measured precedes it. */
function checkPhases(requests: readonly Timed[], windowStart: bigint, report: Flag): void {
  for (const { raw, start, end } of requests) {
    const at = `seq ${String(raw.seq)}`;
    if (raw.phase === 'measured') {
      if (start < windowStart) report('phase', `${at}: measured, but sent before the window`);
    } else if (raw.method !== 'GET') {
      report('phase', `${at}: a write during warm-up`);
    } else if ((end ?? start) > windowStart) {
      report('phase', `${at}: warm-up read not finished before the window`);
    }
  }
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** The intended edit, or `null` when the request shape alone must be refused. */
function intendedEdit(raw: TraceRequest, target: Target): Edit | null {
  const parsed = parseExact(raw.requestBody ?? '');
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const action = raw.method === 'POST' ? 'remove' : 'put';
  const allowed = ['expectedRevision', 'reason'];
  if (action === 'put') {
    allowed.push('value');
    if (target.subjectKind === 'account') {
      allowed.push('effect');
      const effect = parsed.value['effect'];
      if (effect !== 'grant' && effect !== 'revoke') return null;
    }
  }
  if (!Object.keys(parsed.value).every((key) => allowed.includes(key))) return null;
  // The model validates the remaining types itself.
  return { ...parsed.value, ...target, action, actor: raw.actor } as unknown as Edit;
}

/** `PUT` names the entry; `POST` names its `/remove`. */
function targetOf({ method, path }: TraceRequest): Target | null {
  if (method === 'GET' || (method === 'POST' && !path.endsWith(REMOVE))) return null;
  const entry = method === 'POST' ? path.slice(0, -REMOVE.length) : path;
  const plan = PLAN_GRANT.exec(entry);
  const match = plan ?? OVERRIDE.exec(entry);
  const [, subjectId, capabilityKey] = match ?? [];
  if (subjectId === undefined || capabilityKey === undefined) return null;
  return { subjectKind: plan === null ? 'account' : 'plan', subjectId, capabilityKey };
}

/**
 * Check one answered write and apply it to the model. Returns the expected
 * history (`null` if it changed nothing), or `'lost'` when the state after it
 * cannot be known.
 */
function checkWrite(
  model: ReferenceModel,
  raw: TraceRequest,
  target: Target,
  report: Flag,
): ExpectedHistory | null | 'lost' {
  const at = `write seq ${String(raw.seq)}`;
  const status = raw.status ?? 0;
  const parsed = parseExact(raw.responseBody ?? '');
  const body = parsed.ok ? parsed.value : undefined;

  if (status >= 500) {
    report('server-error', `${at}: status ${String(status)}`);
    const error = isRecord(body) ? body['error'] : undefined;
    const details = isRecord(error) ? error['details'] : undefined;
    return isRecord(details) && details['outcome'] === 'not_committed' ? null : 'lost';
  }

  const edit = intendedEdit(raw, target);
  if (status !== 200 && status !== 201) {
    let expected: EditResult | null;
    try {
      // An impossible history ID makes the model refuse to change anything.
      expected = edit === null ? null : model.apply(edit, -1);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      report('write-mismatch', `${at}: a valid edit was refused with ${String(status)}`);
      return null;
    }
    if (expected?.ok === true) {
      report('write-mismatch', `${at}: a valid no-op was refused with ${String(status)}`);
      return null;
    }
    const code = expected?.code ?? 'validation_failed';
    if (status !== (expected?.status ?? 400)) {
      report('status-mismatch', `${at}: status ${String(status)}, expected ${code}`);
    } else if (!isError(body, code, true, expected?.currentEntry)) {
      report('error-shape', `${at}: error body is not the expected ${code} envelope`);
    }
    return null;
  }

  if (edit === null) {
    report('write-mismatch', `${at}: an invalid request was acknowledged`);
    return null;
  }
  const revision = isRecord(body) ? body['policyRevision'] : undefined;
  let result: EditResult;
  try {
    result = model.apply(edit, typeof revision === 'number' ? revision : -1);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    report('write-mismatch', `${at}: acknowledged revision does not advance the policy`);
    return 'lost';
  }
  if (!result.ok) {
    report('write-mismatch', `${at}: acknowledged, but the model expects ${result.code}`);
    return null;
  }
  const { changed, entry, policyRevision } = result;
  if (status !== result.status) {
    report('status-mismatch', `${at}: status ${String(status)}, expected ${String(result.status)}`);
  }
  if (!isDeepStrictEqual(body, { changed, entry, policyRevision })) {
    report('write-mismatch', `${at}: acknowledgement differs from the model`);
  }
  return result.history;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Actor names and reasons as they would appear inside a JSON string. A successful
 * read is compared exactly, but an error message is free text.
 */
function adminText(requests: readonly Timed[], actors: readonly string[]): string[] {
  const texts = new Set(actors);
  for (const { raw } of requests) {
    if (raw.actor !== null) texts.add(raw.actor);
    const parsed = raw.method === 'GET' ? undefined : parseExact(raw.requestBody ?? '');
    const reason = parsed?.ok === true && isRecord(parsed.value) ? parsed.value['reason'] : null;
    if (typeof reason === 'string' && reason.trim().length >= SHORTEST_SEARCHED_REASON) {
      texts.add(reason.trim());
    }
  }
  return [...texts].filter((text) => text !== '').map((text) => JSON.stringify(text).slice(1, -1));
}

/** Check what does not depend on state; return the read if its body still needs a revision. */
function screenRead(
  model: ReferenceModel,
  read: Read,
  secrets: readonly string[],
  report: Flag,
): PendingRead | null {
  const at = `read seq ${String(read.raw.seq)}`;
  const status = read.raw.status ?? 0;
  const text = read.raw.responseBody ?? '';
  const parsed = parseExact(text);
  const body = parsed.ok ? parsed.value : undefined;
  if (leaks(body) || (status >= 400 && secrets.some((secret) => text.includes(secret)))) {
    report('leak', `${at}: response exposes an actor or reason`);
  }
  // Which error applies depends only on the static catalog, not on the revision.
  const expected = model.evaluate(read.accountId, read.capabilityKey);
  if (status >= 500) {
    report('server-error', `${at}: status ${String(status)}`);
    return null;
  }
  if (status !== (expected.ok ? 200 : expected.status)) {
    report('status-mismatch', `${at}: status ${String(status)}`);
  } else if (!expected.ok) {
    if (!isError(body, expected.code, false)) {
      report('error-shape', `${at}: error body is not the expected ${expected.code} envelope`);
    }
  } else {
    const revision = isRecord(body) ? body['policyRevision'] : undefined;
    if (typeof revision === 'number' && revision >= 0 && read.end !== null) {
      return { read, end: read.end, body, revision };
    }
    report('read-shape', `${at}: not an exact JSON body with a policy revision`);
  }
  return null;
}

/** Number of leading items for which `before` holds. */
function countWhile<T>(items: readonly T[], before: (item: T) => boolean): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const item = items[middle];
    if (item !== undefined && before(item)) low = middle + 1;
    else high = middle;
  }
  return low;
}

const byTime = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);

/** Read against writes, then read against reads that completed before it began. */
function checkOrder(
  reads: readonly PendingRead[],
  writes: readonly WritePoint[],
  report: Flag,
): number {
  const committed = new Set([0, ...writes.map((write) => write.revision)]);
  const accepted: PendingRead[] = [];
  let overlapping = 0;
  for (const item of reads) {
    const { read, end, revision } = item;
    const at = `read seq ${String(read.raw.seq)}: revision ${String(revision)}`;
    const acknowledged = countWhile(writes, (write) => write.end < read.start);
    const invoked = countWhile(writes, (write) => write.start <= end);
    if (invoked > acknowledged) overlapping += 1;
    const lower = writes[acknowledged - 1]?.revision ?? 0;
    const upper = writes[invoked - 1]?.revision ?? 0;
    if (revision < lower) report('stale', `${at}, but ${String(lower)} was already acknowledged`);
    else if (revision > upper) {
      report('future', `${at}, but only ${String(upper)} could exist`);
    } else if (!committed.has(revision)) {
      report('unknown-revision', `${at} was never committed`);
    } else accepted.push(item);
  }
  const completed = [...accepted].sort((a, b) => byTime(a.end, b.end));
  let next = 0;
  let floor = 0;
  for (const item of accepted.sort((a, b) => byTime(a.read.start, b.read.start))) {
    for (let done = completed[next]; done !== undefined && done.end < item.read.start;) {
      floor = Math.max(floor, done.revision);
      done = completed[++next];
    }
    if (item.revision < floor) {
      report(
        'regression',
        `read seq ${String(item.read.raw.seq)}: revision ${String(item.revision)} after an earlier read saw ${String(floor)}`,
      );
    }
  }
  return overlapping;
}

// ---------------------------------------------------------------------------

export function checkTrace(
  traceText: string,
  manifestText: string,
  options: CheckOptions = {},
): Report {
  const findings: Finding[] = [];
  const report: Flag = (code, message) => {
    const evidence = (EVIDENCE_CODES as readonly string[]).includes(code);
    findings.push({ kind: evidence ? 'evidence' : 'correctness', code, message });
  };
  const counts = {
    reads: 0,
    writes: 0,
    checkedReads: 0,
    checkedWrites: 0,
    unchecked: 0,
    overlappingReads: 0,
    changes: 0,
  };
  const done = (): Report => ({
    verdict: findings.some((finding) => finding.kind === 'evidence')
      ? 'invalid-evidence'
      : findings.length > 0
        ? 'correctness-failure'
        : 'pass',
    findings,
    scheduleChecked: options.schedule !== undefined,
    counts,
  });

  let manifest: SeedManifest;
  try {
    manifest = parseSeedManifest(JSON.parse(manifestText));
  } catch (error) {
    report('manifest', error instanceof Error ? error.message : 'unreadable manifest');
    return done();
  }
  const sha256 = createHash('sha256').update(manifestText).digest('hex');
  const trace = readTrace(traceText, sha256, report);
  if (trace === null) return done();

  if (options.schedule !== undefined) {
    const mismatch = scheduleMismatch(
      options.schedule,
      trace.requests.map(({ raw }) => raw),
    );
    if (mismatch !== undefined) report('missing-records', mismatch);
  }
  const actors = options.actors ?? [];
  const model = new ReferenceModel(manifest, actors);
  // While the model is still at the seeded state.
  checkInitialState(model, manifest, trace.initial, report);
  checkPhases(trace.requests, BigInt(trace.final.window.start), report);

  // Keep elapsed timestamps in the capture. Give the ordering sweep a composite
  // timestamp so that actual event order resolves ties without changing latency.
  const events = new Set<number>();
  const ordered = trace.requests.some(
    ({ raw }) => raw.startEvent !== undefined || raw.endEvent !== undefined,
  );
  const position = (stamp: bigint, event: number | undefined) => {
    if (event === undefined || !Number.isSafeInteger(event) || event < 0 || events.has(event)) {
      report('clock', 'missing, invalid or repeated event sequence');
      return stamp << 53n;
    }
    events.add(event);
    return (stamp << 53n) + BigInt(event);
  };
  const requests = ordered
    ? trace.requests.map((timed) => {
        const { raw, start, end } = timed;
        // Never sent, so it has no event; its stamp still moves to the same scale.
        if (raw.startEvent === undefined && end === null && raw.endEvent === undefined)
          return { ...timed, start: start << 53n };
        const invoked = position(start, raw.startEvent);
        const completed = end === null ? null : position(end, raw.endEvent);
        if (
          completed !== null &&
          (completed <= invoked || (raw.endEvent ?? -1) <= (raw.startEvent ?? -1))
        ) {
          report('clock', `seq ${String(raw.seq)}: completion did not follow invocation`);
        }
        return { ...timed, start: invoked, end: completed };
      })
    : trace.requests;

  const reads: Read[] = [];
  const writes: { timed: Timed; target: Target }[] = [];
  for (const timed of requests) {
    const { method, path, seq, cacheControl } = timed.raw;
    if (method === 'GET') counts.reads += 1;
    else counts.writes += 1;
    if (timed.end !== null && cacheControl !== 'no-store') {
      report('cache-control', `seq ${String(seq)}: the response is not marked no-store`);
    }
    const [, accountId, capabilityKey] = (method === 'GET' ? EVALUATION.exec(path) : null) ?? [];
    const target = targetOf(timed.raw);
    if (accountId !== undefined && capabilityKey !== undefined) {
      reads.push({ ...timed, accountId, capabilityKey });
    } else if (target !== null) writes.push({ timed, target });
    else report('unsupported-request', `seq ${String(seq)}: not an evaluation or a policy edit`);
  }

  // Screen reads, then group those awaiting a comparison by reported revision.
  const pending: PendingRead[] = [];
  const settled: Read[] = [];
  const secrets = adminText(trace.requests, actors);
  for (const read of reads) {
    if (read.end === null) {
      report('dropped-response', `read seq ${String(read.raw.seq)} has no response`);
      continue;
    }
    const item = screenRead(model, read, secrets, report);
    if (item === null) settled.push(read);
    else pending.push(item);
  }
  const waiting = new Map<number, PendingRead[]>();
  for (const item of pending) {
    const group = waiting.get(item.revision);
    if (group === undefined) waiting.set(item.revision, [item]);
    else group.push(item);
  }
  const compare = () => {
    for (const item of waiting.get(model.policyRevision) ?? []) {
      const expected = model.evaluate(item.read.accountId, item.read.capabilityKey);
      const matched = expected.ok && isDeepStrictEqual(item.body, expected.body);
      if (!matched && !leaks(item.body)) {
        report(
          'read-mismatch',
          `read seq ${String(item.read.raw.seq)}: body differs from the model at revision ${String(item.revision)}`,
        );
      }
    }
    waiting.delete(model.policyRevision);
  };

  // Replay the single writer in invocation order.
  // The writer is serialized, so equal invocation stamps are reported below.
  writes.sort((a, b) => byTime(a.timed.start, b.timed.start));
  const points: WritePoint[] = [];
  const changes: ExpectedHistory[] = [];
  /** Invocation of the first write whose effect is unknown. */
  let lostAt: bigint | null = null;
  let previousEnd = 0n;
  compare();
  for (const { timed, target } of writes) {
    const { raw, start, end } = timed;
    if (end === null) {
      report('dropped-response', `write seq ${String(raw.seq)} has no response`);
      lostAt = start;
      break;
    }
    if (start < previousEnd) {
      report('writer-not-serialized', `write seq ${String(raw.seq)} overlaps the previous write`);
    }
    previousEnd = end;
    const history = checkWrite(model, raw, target, report);
    if (history === 'lost') {
      lostAt = start;
      break;
    }
    counts.checkedWrites += 1;
    if (history !== null) {
      changes.push(history);
      compare();
    }
    points.push({ start, end, revision: model.policyRevision });
  }
  counts.changes = changes.length;

  // A read that may have followed a write of unknown effect cannot be judged.
  const decidable = (end: bigint) => lostAt === null || end < lostAt;
  const judged = pending.filter((item) => decidable(item.end));
  counts.overlappingReads = checkOrder(judged, points, report);
  counts.checkedReads = judged.length + settled.length;
  counts.unchecked = counts.reads + counts.writes - counts.checkedReads - counts.checkedWrites;
  if (counts.unchecked > 0) {
    report('unchecked', `${String(counts.unchecked)} requests could not be checked`);
  }

  checkFinalState(model, manifest, lostAt === null ? changes : null, trace.final, report);
  return done();
}
