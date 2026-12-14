/**
 * A synthetic version 2 trace for the checker tests (M5-T03, M5-T04, O26).
 * Bodies, history and final rows are written by hand against
 * `tests/reference/fixtures/hand.manifest.json`, so a passing run does not
 * merely compare the model with itself.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkTrace } from '../../benchmarks/checker/check.ts';
import { TRACE_CLOCK, TRACE_VERSION } from '../../benchmarks/checker/trace.ts';
import type {
  TraceCurrentRow,
  TraceHistoryRow,
  TraceRequest,
} from '../../benchmarks/checker/trace.ts';
import { readSeedManifest } from '../reference/manifest.ts';

export const manifestPath = fileURLToPath(
  new URL('../reference/fixtures/hand.manifest.json', import.meta.url),
);
export const manifestText = readFileSync(manifestPath, 'utf8');
export const manifest = readSeedManifest(manifestPath);

export const json = JSON.stringify;
export const PLAN_PATH = '/v1/plans/pro/grants/portfolios.max';
export const OVERRIDE_PATH = '/v1/accounts/acct_000001/overrides/portfolios.max';
export const ACTORS = ['alice', 'bob'];

export function read(
  seq: number,
  account: string,
  capability: string,
  times: [number, number],
  body: unknown,
  status = 200,
): TraceRequest {
  return {
    kind: 'request',
    seq,
    phase: 'measured',
    method: 'GET',
    path: `/v1/accounts/${account}/entitlements/${capability}`,
    actor: null,
    requestBody: null,
    start: String(times[0]),
    end: String(times[1]),
    status,
    cacheControl: 'no-store',
    responseBody: json(body),
  };
}

export function write(
  seq: number,
  method: 'PUT' | 'POST',
  path: string,
  times: [number, number],
  actor: string | null,
  request: unknown,
  status: number,
  response: unknown,
): TraceRequest {
  return {
    kind: 'request',
    seq,
    phase: 'measured',
    method,
    path,
    actor,
    requestBody: json(request),
    start: String(times[0]),
    end: String(times[1]),
    status,
    cacheControl: 'no-store',
    responseBody: json(response),
  };
}

/** `acct_000001` on `pro`, `portfolios.max`, deciding by plan. */
export const inherited = (value: number, policyRevision: number) => ({
  accountId: 'acct_000001',
  capability: 'portfolios.max',
  type: 'integer',
  allowed: true,
  value,
  explanation: { source: 'plan', plan: { id: 'pro', grant: { value } }, override: null },
  policyRevision,
});
export const before = inherited(50, 0);
export const planned = inherited(60, 1);
export const overridden = {
  accountId: 'acct_000001',
  capability: 'portfolios.max',
  type: 'integer',
  allowed: true,
  value: 70,
  explanation: {
    source: 'override',
    plan: { id: 'pro', grant: { value: 60 } },
    override: { effect: 'grant', value: 70 },
  },
  policyRevision: 3,
};
export const revoked = (grant: number, policyRevision: number) => ({
  accountId: 'acct_000001',
  capability: 'portfolios.max',
  type: 'integer',
  allowed: false,
  value: null,
  explanation: {
    source: 'override',
    plan: { id: 'pro', grant: { value: grant } },
    override: { effect: 'revoke' },
  },
  policyRevision,
});

const ssoRevoked = {
  accountId: 'acct_000002',
  capability: 'sso',
  type: 'boolean',
  allowed: false,
  value: null,
  explanation: {
    source: 'override',
    plan: { id: 'pro', grant: { value: true } },
    override: { effect: 'revoke' },
  },
  policyRevision: 3,
};

const saved = (changed: boolean, entry: object | null, policyRevision: number) => ({
  changed,
  entry: entry === null ? null : { capabilityKey: 'portfolios.max', ...entry },
  policyRevision,
});

export interface Page {
  items: Record<string, unknown>[];
  nextBefore: number | null;
}

export interface Scenario {
  header: Record<string, unknown>;
  initial: Record<string, unknown> & { historyCount: number; current: TraceCurrentRow[] };
  requests: TraceRequest[];
  history: TraceHistoryRow[];
  current: TraceCurrentRow[];
  /** The history API's pages, stringified into `apiHistory` unless already text. */
  pages: (Page | string)[];
  window: unknown;
}

export function seededRows(): TraceCurrentRow[] {
  return [
    ...manifest.planGrants.map(([subjectId, capabilityKey, value]) => ({
      subjectKind: 'plan' as const,
      subjectId,
      capabilityKey,
      effect: null,
      value: json(value),
      revision: 0,
    })),
    ...manifest.overrides.map((override) => ({
      subjectKind: 'account' as const,
      subjectId: override[0],
      capabilityKey: override[1],
      effect: override[2],
      value: override[2] === 'grant' ? json(override[3]) : null,
      revision: 0,
    })),
  ];
}

function row(
  id: number,
  subjectKind: 'plan' | 'account',
  operation: 'create' | 'update' | 'delete',
  before: string | null,
  after: string | null,
  actor: string | null,
  reason: string | null,
): TraceHistoryRow {
  return {
    id,
    at: '2026-12-14T12:00:00.000Z',
    subjectKind,
    subjectId: subjectKind === 'plan' ? 'pro' : 'acct_000001',
    capabilityKey: 'portfolios.max',
    actor,
    operation,
    before,
    after,
    reason,
  };
}

/** A history row as the API returns it. */
export function item(source: TraceHistoryRow): Record<string, unknown> {
  return {
    ...source,
    before: source.before === null ? null : (JSON.parse(source.before) as unknown),
    after: source.after === null ? null : (JSON.parse(source.after) as unknown),
  };
}

/** The D14 error envelope of a refused write. */
export const refusal = (code: string, details: object = {}) => ({
  error: { code, message: 'Refused', details: { outcome: 'not_committed', ...details } },
});

/**
 * Six changes with gaps in their IDs (both kinds; create, update, remove and
 * re-create), one refused and one no-op edit, and reads that overlap edits.
 */
export function passing(): Scenario {
  const history = [
    row(1, 'plan', 'update', '{"value":50}', '{"value":60}', 'alice', 'raise limit'),
    row(3, 'account', 'create', null, '{"effect":"grant","value":70}', 'alice', null),
    row(4, 'account', 'delete', '{"effect":"grant","value":70}', null, null, null),
    row(7, 'account', 'create', null, '{"effect":"revoke"}', 'bob', 'contract ended'),
    row(8, 'plan', 'delete', '{"value":60}', null, null, null),
    row(9, 'plan', 'create', null, '{"value":80}', 'alice', null),
  ];
  const current = seededRows().map((entry) =>
    entry.subjectId === 'pro' && entry.capabilityKey === 'portfolios.max'
      ? { ...entry, value: '80', revision: 9 }
      : entry,
  );
  current.push({
    subjectKind: 'account',
    subjectId: 'acct_000001',
    capabilityKey: 'portfolios.max',
    effect: 'revoke',
    value: null,
    revision: 7,
  });
  return {
    header: {
      kind: 'header',
      version: TRACE_VERSION,
      clock: TRACE_CLOCK,
      profile: 'hand',
      manifestSha256: createHash('sha256').update(manifestText).digest('hex'),
    },
    initial: { kind: 'initial', historyCount: 0, current: seededRows() },
    requests: [
      { ...read(0, 'acct_000001', 'portfolios.max', [1, 2], before), phase: 'warmup' },
      read(1, 'acct_000001', 'portfolios.max', [10, 20], before),
      write(
        2,
        'PUT',
        PLAN_PATH,
        [100, 200],
        'alice',
        { value: 60, expectedRevision: 0, reason: ' raise limit ' },
        200,
        saved(true, { value: 60, revision: 1 }, 1),
      ),
      // Three reads overlap the first write: new, then (overlapping it) still old.
      read(3, 'acct_000001', 'portfolios.max', [110, 160], planned),
      read(4, 'acct_000001', 'portfolios.max', [150, 180], before),
      read(5, 'acct_000001', 'portfolios.max', [210, 220], planned),
      write(
        6,
        'PUT',
        OVERRIDE_PATH,
        [300, 400],
        'alice',
        { effect: 'grant', value: 70, expectedRevision: null },
        201,
        saved(true, { effect: 'grant', value: 70, revision: 3 }, 3),
      ),
      read(7, 'acct_000001', 'portfolios.max', [350, 380], planned),
      read(8, 'acct_000001', 'portfolios.max', [410, 420], overridden),
      read(9, 'acct_000002', 'sso', [430, 440], ssoRevoked),
      read(
        10,
        'acct_999999',
        'sso',
        [450, 460],
        { error: { code: 'account_not_found', message: 'Account not found', details: {} } },
        404,
      ),
      write(
        11,
        'POST',
        `${OVERRIDE_PATH}/remove`,
        [500, 600],
        null,
        { expectedRevision: 3 },
        200,
        saved(true, null, 4),
      ),
      read(12, 'acct_000001', 'portfolios.max', [610, 620], inherited(60, 4)),
      write(
        13,
        'PUT',
        OVERRIDE_PATH,
        [700, 800],
        'bob',
        { effect: 'revoke', expectedRevision: null, reason: 'contract ended' },
        201,
        saved(true, { effect: 'revoke', revision: 7 }, 7),
      ),
      read(14, 'acct_000001', 'portfolios.max', [810, 820], revoked(60, 7)),
      write(
        15,
        'POST',
        `${OVERRIDE_PATH}/remove`,
        [830, 840],
        'alice',
        { expectedRevision: 3 },
        409,
        refusal('revision_conflict', {
          currentEntry: { capabilityKey: 'portfolios.max', effect: 'revoke', revision: 7 },
        }),
      ),
      write(
        16,
        'PUT',
        OVERRIDE_PATH,
        [850, 860],
        'alice',
        { effect: 'revoke', expectedRevision: 7 },
        200,
        saved(false, { effect: 'revoke', revision: 7 }, 7),
      ),
      read(17, 'acct_000001', 'portfolios.max', [870, 880], revoked(60, 7)),
      write(
        18,
        'POST',
        `${PLAN_PATH}/remove`,
        [900, 910],
        null,
        { expectedRevision: 1 },
        200,
        saved(true, null, 8),
      ),
      write(
        19,
        'PUT',
        PLAN_PATH,
        [920, 930],
        'alice',
        { value: 80, expectedRevision: null },
        201,
        saved(true, { value: 80, revision: 9 }, 9),
      ),
      read(20, 'acct_000001', 'portfolios.max', [950, 960], revoked(80, 9)),
    ],
    history,
    current,
    pages: [{ items: history.map(item).reverse(), nextBefore: null }],
    window: { start: '5', end: '1000' },
  };
}

export function lines(scenario: Scenario, requestCount = scenario.requests.length) {
  const { header, initial, requests, history, current, pages, window } = scenario;
  const apiHistory = pages.map((page) => (typeof page === 'string' ? page : json(page)));
  const final = { kind: 'final', history, current, apiHistory, window, requestCount };
  return [header, initial, ...requests, final].map((record) => json(record)).join('\n');
}

export function outcome(input: string | Scenario) {
  const text = typeof input === 'string' ? input : lines(input);
  const report = checkTrace(text, manifestText, { actors: ACTORS });
  return {
    verdict: report.verdict,
    codes: [...new Set(report.findings.map((finding) => finding.code))].sort(),
  };
}

/** The passing scenario with some fields of request `seq` replaced. */
export function patch(seq: number, fields: object, scenario = passing()): Scenario {
  scenario.requests = scenario.requests.map((request) =>
    request.seq === seq ? { ...request, ...fields } : request,
  );
  return scenario;
}

export const passed = { verdict: 'pass', codes: [] };
export const rejected = (...codes: string[]) => ({
  verdict: 'correctness-failure',
  codes: codes.sort(),
});
export const invalid = (...codes: string[]) => ({
  verdict: 'invalid-evidence',
  codes: codes.sort(),
});
