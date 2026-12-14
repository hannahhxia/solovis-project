/**
 * Offline trace checker (M2-T04; D6, D18 O26), written from the design and the
 * independent model in `tests/reference`, never from production code.
 *
 * One model instance is advanced through the writes in writer order, and each
 * read is evaluated when the model reaches the revision the read reported, so
 * state is never copied.
 *
 * Real-time rule: A precedes B only if `A.end < B.start`. Equal stamps do not
 * establish an order, so the two count as concurrent.
 *
 * Scope: one serialized writer. It is not a linearizability checker for
 * concurrent writers or ambiguous outcomes.
 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { SubjectKind } from '@solovis/shared';
import { ReferenceModel } from '../../tests/reference/model.ts';
import type { Edit, EditResult, ExpectedHistory } from '../../tests/reference/model.ts';
import { parseSeedManifest } from '../../tests/reference/manifest.ts';
import type { SeedManifest } from '../../tests/reference/manifest.ts';
import { TRACE_CLOCK, TRACE_VERSION } from './trace.ts';
import { scheduleMismatch, type ScheduledRequest } from './schedule.ts';
import type { TraceCurrentRow, TraceFinal, TraceHistoryRow, TraceRequest } from './trace.ts';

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
  /** `null` when no response was received. */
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
  matched: boolean;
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

type Flag = (code: FindingCode, message: string) => void;

const EVALUATION = /^\/v1\/accounts\/([^/?]+)\/entitlements\/([^/?]+)$/;
const PLAN_GRANT = /^\/v1\/plans\/([^/?]+)\/grants\/([^/?]+)$/;
const OVERRIDE = /^\/v1\/accounts\/([^/?]+)\/overrides\/([^/?]+)$/;
const STAMP = /^(0|[1-9][0-9]*)$/;

type Reviver = (key: string, value: unknown, context: { source?: string }) => unknown;
const parseWithSource = JSON.parse as (text: string, reviver: Reviver) => unknown;

/** Parse, refusing any number that is not a canonical safe integer, so none is rounded. */
function parseExact(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const value = parseWithSource(text, (_key, item, context) => {
      if (
        typeof item === 'number' &&
        (!Number.isSafeInteger(item) || context.source !== String(item))
      ) {
        throw new SyntaxError('non-canonical number');
      }
      return item;
    });
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasKeys(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return isRecord(value) && isDeepStrictEqual(Object.keys(value).sort(), keys.sort());
}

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
  readonly requests: readonly Timed[];
  readonly final: TraceFinal;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

/** One request record, or the finding code that rejects it. */
function request(record: Record<string, unknown>): Timed | 'trace' | 'clock' {
  const { seq, method, path, actor, requestBody, start, end, status, responseBody } = record;
  if (
    !Number.isSafeInteger(seq) ||
    (method !== 'GET' && method !== 'PUT') ||
    typeof path !== 'string' ||
    !isNullableString(actor) ||
    !isNullableString(requestBody) ||
    !isNullableString(responseBody) ||
    !(status === null || Number.isSafeInteger(status)) ||
    (end === null) !== (status === null) ||
    (end === null) !== (responseBody === null)
  ) {
    return 'trace';
  }
  if (typeof start !== 'string' || !STAMP.test(start)) return 'clock';
  if (end !== null && (typeof end !== 'string' || !STAMP.test(end))) return 'clock';
  const timed = {
    raw: record as unknown as TraceRequest,
    start: BigInt(start),
    end: end === null ? null : BigInt(end),
  };
  return timed.end !== null && timed.end < timed.start ? 'clock' : timed;
}

/** `null` after reporting why the trace cannot be checked at all. */
function readTrace(text: string, manifestSha256: string, report: Flag): Trace | null {
  const requests: Timed[] = [];
  const seen = new Set<number>();
  let header = false;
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
    } else if (record['kind'] === 'request') {
      const timed = request(record);
      if (typeof timed === 'string') return fail(timed, 'malformed request record or timestamps');
      if (seen.has(timed.raw.seq)) return fail('trace', `duplicate seq ${String(timed.raw.seq)}`);
      seen.add(timed.raw.seq);
      requests.push(timed);
    } else if (record['kind'] === 'final') {
      if (!Array.isArray(record['history']) || !Array.isArray(record['current'])) {
        return fail('trace', 'final record needs history and current arrays');
      }
      final = record as unknown as TraceFinal;
    } else {
      return fail('trace', 'unexpected record kind or second header');
    }
  }
  if (!header || final === null) {
    report('missing-records', 'header or final record is missing (truncated trace?)');
    return null;
  }
  if (final.requestCount !== requests.length) {
    report(
      'missing-records',
      `final record declares requestCount ${String(final.requestCount ?? 'nothing')}, trace has ${String(requests.length)} requests`,
    );
  }
  if (requests.length === 0) report('missing-records', 'the trace has no requests');
  return { requests, final };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/** The intended edit, or `null` when the request shape alone must be refused. */
function intendedEdit(raw: TraceRequest, target: Target): Edit | null {
  const parsed = parseExact(raw.requestBody ?? '');
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const allowed = ['value', 'expectedRevision', 'reason'];
  if (target.subjectKind === 'account') {
    allowed.push('effect');
    const effect = parsed.value['effect'];
    if (effect !== 'grant' && effect !== 'revoke') return null;
  }
  if (!Object.keys(parsed.value).every((key) => allowed.includes(key))) return null;
  // The model validates the remaining types itself.
  return { ...parsed.value, ...target, action: 'put', actor: raw.actor } as unknown as Edit;
}

function targetOf(path: string): Target | null {
  const plan = PLAN_GRANT.exec(path);
  const match = plan ?? OVERRIDE.exec(path);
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

/** Check what does not depend on state; return the read if its body still needs a revision. */
function screenRead(model: ReferenceModel, read: Read, report: Flag): PendingRead | null {
  const at = `read seq ${String(read.raw.seq)}`;
  const status = read.raw.status ?? 0;
  const parsed = parseExact(read.raw.responseBody ?? '');
  const body = parsed.ok ? parsed.value : undefined;
  if (leaks(body)) report('leak', `${at}: response exposes an actor or reason`);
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
      return { read, end: read.end, body, revision, matched: false };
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
  const latest = writes.at(-1)?.revision ?? 0;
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
      report('future', `${at}, but only ${String(upper)} could exist (latest ${String(latest)})`);
    } else if (!committed.has(revision)) {
      report('unknown-revision', `${at} was never committed`);
    } else if (item.matched) accepted.push(item);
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
// Final database state
// ---------------------------------------------------------------------------

function storedJson(text: unknown): unknown {
  if (text === null) return null;
  const parsed = typeof text === 'string' ? parseExact(text) : { ok: false as const };
  // A stored "null" is not SQL NULL, and unparsable text matches nothing.
  return parsed.ok && parsed.value !== null ? parsed.value : undefined;
}

function checkHistory(
  rows: readonly TraceHistoryRow[],
  expected: readonly ExpectedHistory[],
  report: Flag,
): void {
  const byId = new Map<number, TraceHistoryRow>();
  let previous = 0;
  for (const row of rows) {
    if (!Number.isSafeInteger(row.id) || row.id <= previous) {
      report('history-order', `history ID ${String(row.id)} is not strictly increasing`);
    }
    previous = row.id;
    byId.set(row.id, row);
  }
  for (const want of expected) {
    const row = byId.get(want.id);
    if (row === undefined) {
      report('history-missing', `no history ${String(want.id)} for an acknowledged change`);
      continue;
    }
    byId.delete(want.id);
    const got = { ...row, before: storedJson(row.before), after: storedJson(row.after) };
    if (!isDeepStrictEqual(got, { ...want })) {
      report('history-mismatch', `history ${String(want.id)} differs from the intended change`);
    }
  }
  for (const id of byId.keys()) {
    report('history-extra', `history ${String(id)} matches no acknowledged change`);
  }
}

const keyOf = (kind: string, subject: string, capability: string) =>
  `${kind} ${subject} ${capability}`;

/** Every seeded or edited key must hold what the replayed model holds, and no other key exists. */
function checkCurrent(
  model: ReferenceModel,
  manifest: SeedManifest,
  changes: readonly ExpectedHistory[],
  rows: readonly TraceCurrentRow[],
  report: Flag,
): void {
  const current = new Map<string, TraceCurrentRow>();
  for (const row of rows) {
    const key = keyOf(row.subjectKind, row.subjectId, row.capabilityKey);
    if (current.has(key)) report('final-state-mismatch', `duplicate current row ${key}`);
    current.set(key, row);
  }
  const edited = new Set<string>();
  const check = (kind: SubjectKind, subject: string, capability: string) => {
    const key = keyOf(kind, subject, capability);
    const entry = model.entry(kind, subject, capability);
    const row = current.get(key);
    current.delete(key);
    const same =
      entry === null
        ? row === undefined
        : row !== undefined &&
          row.effect === ('effect' in entry ? entry.effect : null) &&
          storedJson(row.value) === ('value' in entry ? entry.value : null) &&
          row.revision === entry.revision;
    if (!same) {
      const code = edited.has(key) ? 'final-state-mismatch' : 'seed-mismatch';
      report(code, `current policy for ${key} differs from the replay`);
    }
  };
  for (const item of changes) {
    const key = keyOf(item.subjectKind, item.subjectId, item.capabilityKey);
    if (edited.has(key)) continue;
    edited.add(key);
    check(item.subjectKind, item.subjectId, item.capabilityKey);
  }
  for (const [plan, capability] of manifest.planGrants) {
    if (!edited.has(keyOf('plan', plan, capability))) check('plan', plan, capability);
  }
  for (const [account, capability] of manifest.overrides) {
    if (!edited.has(keyOf('account', account, capability))) check('account', account, capability);
  }
  for (const key of current.keys()) {
    report('seed-mismatch', `unexpected current row ${key}`);
  }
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
  const model = new ReferenceModel(manifest, options.actors ?? []);

  const reads: Read[] = [];
  const writes: { timed: Timed; target: Target }[] = [];
  for (const timed of trace.requests) {
    const { method, path, seq } = timed.raw;
    if (method === 'GET') counts.reads += 1;
    else counts.writes += 1;
    const [, accountId, capabilityKey] = (method === 'GET' ? EVALUATION.exec(path) : null) ?? [];
    const target = method === 'PUT' ? targetOf(path) : null;
    if (accountId !== undefined && capabilityKey !== undefined) {
      reads.push({ ...timed, accountId, capabilityKey });
    } else if (target !== null) writes.push({ timed, target });
    else report('unsupported-request', `seq ${String(seq)}: not an evaluation or a policy PUT`);
  }

  // Screen reads, then group those awaiting a comparison by reported revision.
  const pending: PendingRead[] = [];
  const settled: Read[] = [];
  for (const read of reads) {
    if (read.end === null) {
      report('dropped-response', `read seq ${String(read.raw.seq)} has no response`);
      continue;
    }
    const item = screenRead(model, read, report);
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
      item.matched = expected.ok && isDeepStrictEqual(item.body, expected.body);
      if (!item.matched && !leaks(item.body)) {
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
    if (lostAt !== null) break;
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

  if (lostAt === null) {
    checkHistory(trace.final.history, changes, report);
    checkCurrent(model, manifest, changes, trace.final.current, report);
  }
  return done();
}
