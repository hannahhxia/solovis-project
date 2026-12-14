/**
 * Synthetic traces for the trace checker (M2-T04, O26). Bodies are written by
 * hand against `tests/reference/fixtures/hand.manifest.json`, so a passing run
 * does not merely compare the model with itself. Each rejection asserts the
 * exact set of finding codes, so it cannot pass for another reason.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { checkTrace } from '../../benchmarks/checker/check.ts';
import { TRACE_CLOCK, TRACE_VERSION } from '../../benchmarks/checker/trace.ts';
import type {
  TraceCurrentRow,
  TraceHistoryRow,
  TraceRequest,
} from '../../benchmarks/checker/trace.ts';
import { readSeedManifest } from '../reference/manifest.ts';

const manifestPath = fileURLToPath(
  new URL('../reference/fixtures/hand.manifest.json', import.meta.url),
);
const manifestText = readFileSync(manifestPath, 'utf8');
const manifest = readSeedManifest(manifestPath);

const json = JSON.stringify;
const PLAN_PATH = '/v1/plans/pro/grants/portfolios.max';
const OVERRIDE_PATH = '/v1/accounts/acct_000001/overrides/portfolios.max';

function read(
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
    method: 'GET',
    path: `/v1/accounts/${account}/entitlements/${capability}`,
    actor: null,
    requestBody: null,
    start: String(times[0]),
    end: String(times[1]),
    status,
    responseBody: json(body),
  };
}

function write(
  seq: number,
  target: string,
  times: [number, number],
  request: unknown,
  status: number,
  response: unknown,
): TraceRequest {
  return {
    kind: 'request',
    seq,
    method: 'PUT',
    path: target,
    actor: 'alice',
    requestBody: json(request),
    start: String(times[0]),
    end: String(times[1]),
    status,
    responseBody: json(response),
  };
}

/** acct_000001 is on `pro` with no override until the second write. */
const limit = (value: number, policyRevision: number, grant = value) => ({
  accountId: 'acct_000001',
  capability: 'portfolios.max',
  type: 'integer',
  allowed: true,
  value,
  explanation:
    policyRevision < 3
      ? { source: 'plan', plan: { id: 'pro', grant: { value: grant } }, override: null }
      : {
          source: 'override',
          plan: { id: 'pro', grant: { value: grant } },
          override: { effect: 'grant', value },
        },
  policyRevision,
});
const before = limit(50, 0);
const planned = limit(60, 1);
const overridden = limit(70, 3, 60);

interface Scenario {
  header: Record<string, unknown>;
  requests: TraceRequest[];
  history: TraceHistoryRow[];
  current: TraceCurrentRow[];
}

function seededRows(): TraceCurrentRow[] {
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

/** Two writes (revisions 1 and 3: IDs may have gaps) and overlapping reads. */
function passing(): Scenario {
  const current = seededRows().map((row) =>
    row.subjectId === 'pro' && row.capabilityKey === 'portfolios.max'
      ? { ...row, value: '60', revision: 1 }
      : row,
  );
  current.push({
    subjectKind: 'account',
    subjectId: 'acct_000001',
    capabilityKey: 'portfolios.max',
    effect: 'grant',
    value: '70',
    revision: 3,
  });
  return {
    header: {
      kind: 'header',
      version: TRACE_VERSION,
      clock: TRACE_CLOCK,
      profile: 'hand',
      manifestSha256: createHash('sha256').update(manifestText).digest('hex'),
    },
    requests: [
      read(1, 'acct_000001', 'portfolios.max', [10, 20], before),
      write(
        2,
        PLAN_PATH,
        [100, 200],
        { value: 60, expectedRevision: 0, reason: ' raise limit ' },
        200,
        {
          changed: true,
          entry: { capabilityKey: 'portfolios.max', value: 60, revision: 1 },
          policyRevision: 1,
        },
      ),
      // Three reads overlap the first write: new, then (overlapping it) still old.
      read(3, 'acct_000001', 'portfolios.max', [110, 160], planned),
      read(4, 'acct_000001', 'portfolios.max', [150, 180], before),
      read(5, 'acct_000001', 'portfolios.max', [210, 220], planned),
      write(
        6,
        OVERRIDE_PATH,
        [300, 400],
        { effect: 'grant', value: 70, expectedRevision: null },
        201,
        {
          changed: true,
          entry: { capabilityKey: 'portfolios.max', effect: 'grant', value: 70, revision: 3 },
          policyRevision: 3,
        },
      ),
      read(7, 'acct_000001', 'portfolios.max', [350, 380], planned),
      read(8, 'acct_000001', 'portfolios.max', [410, 420], overridden),
      read(9, 'acct_000002', 'sso', [430, 440], {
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
      }),
      read(
        10,
        'acct_999999',
        'sso',
        [450, 460],
        { error: { code: 'account_not_found', message: 'Account not found', details: {} } },
        404,
      ),
    ],
    history: [
      {
        id: 1,
        subjectKind: 'plan',
        subjectId: 'pro',
        capabilityKey: 'portfolios.max',
        actor: 'alice',
        operation: 'update',
        before: '{"value":50}',
        after: '{"value":60}',
        reason: 'raise limit',
      },
      {
        id: 3,
        subjectKind: 'account',
        subjectId: 'acct_000001',
        capabilityKey: 'portfolios.max',
        actor: 'alice',
        operation: 'create',
        before: null,
        after: '{"effect":"grant","value":70}',
        reason: null,
      },
    ],
    current,
  };
}

function lines({ header, requests, history, current }: Scenario, requestCount = requests.length) {
  return [header, ...requests, { kind: 'final', history, current, requestCount }]
    .map((record) => json(record))
    .join('\n');
}

function outcome(text: string) {
  const report = checkTrace(text, manifestText, { actors: ['alice'] });
  return {
    verdict: report.verdict,
    codes: [...new Set(report.findings.map((finding) => finding.code))].sort(),
  };
}

/** The passing scenario with some fields of request `seq` replaced. */
function patch(seq: number, fields: Partial<TraceRequest>): Scenario {
  const scenario = passing();
  scenario.requests = scenario.requests.map((item) =>
    item.seq === seq ? { ...item, ...fields } : item,
  );
  return scenario;
}

const rejected = (...codes: string[]) => ({ verdict: 'correctness-failure', codes: codes.sort() });
const invalid = (...codes: string[]) => ({ verdict: 'invalid-evidence', codes: codes.sort() });

describe('trace checker', () => {
  it('never infers an allowed actor from the acknowledgement or history', () => {
    expect(checkTrace(lines(passing()), manifestText).verdict).toBe('correctness-failure');
  });

  it('rejects a dropped record even if the trace footer was shortened to match', () => {
    const scenario = passing();
    const schedule = scenario.requests.map((request, seq) => {
      const due = request.start;
      let intent = null;
      if (request.method === 'PUT') {
        const { expectedRevision: _, ...fields } = JSON.parse(request.requestBody ?? '') as {
          expectedRevision: unknown;
        };
        intent = fields;
      }
      return { seq, method: request.method, path: request.path, intent, due };
    });
    scenario.requests = scenario.requests.map((request, seq) => ({
      ...request,
      seq,
      due: request.start,
    }));
    expect(checkTrace(lines(scenario), manifestText, { actors: ['alice'], schedule }).verdict).toBe(
      'pass',
    );
    const lost = scenario.requests.find((request) => request.method === 'GET');
    scenario.requests = scenario.requests.filter((request) => request !== lost);
    const report = checkTrace(lines(scenario), manifestText, { actors: ['alice'], schedule });
    expect(report.verdict).toBe('invalid-evidence');
    expect(report.findings.map(({ code }) => code)).toContain('missing-records');
  });

  it('passes a trace with overlapping reads and checks every request', () => {
    const report = checkTrace(lines(passing()), manifestText, { actors: ['alice'] });
    expect(report.findings).toEqual([]);
    expect(report.verdict).toBe('pass');
    expect(report.counts).toEqual({
      reads: 8,
      writes: 2,
      checkedReads: 8,
      checkedWrites: 2,
      unchecked: 0,
      overlappingReads: 3,
      changes: 2,
    });
  });

  it('accepts records in any order', () => {
    const scenario = passing();
    scenario.requests.reverse();
    expect(outcome(lines(scenario)).codes).toEqual([]);
  });

  it('treats equal stamps as concurrent, in both directions', () => {
    // Starts exactly at the acknowledgement: the old state is still legal.
    const atAck = patch(5, { start: '200', responseBody: json(before) });
    // Ends exactly at the invocation: the new state is already legal.
    const atInvocation = patch(1, { end: '100', responseBody: json(planned) });
    atInvocation.requests = atInvocation.requests.filter((item) => item.seq !== 4);
    expect(outcome(lines(atInvocation)).codes).toEqual([]);
    atAck.requests = atAck.requests.filter((item) => item.seq !== 3);
    expect(outcome(lines(atAck)).codes).toEqual([]);
  });

  it('rejects a stale read after an acknowledged write', () => {
    expect(outcome(lines(patch(5, { responseBody: json(before) })))).toEqual(rejected('stale'));
  });

  it('rejects a revision from a write not yet invoked', () => {
    expect(outcome(lines(patch(1, { responseBody: json(planned) })))).toEqual(rejected('future'));
  });

  it('rejects a read older than one that completed before it began', () => {
    // Both reads overlap the first write, so only read/read order forbids this.
    const scenario = patch(4, { start: '170' });
    expect(outcome(lines(scenario))).toEqual(rejected('regression'));
  });

  it('rejects a revision that was never committed', () => {
    const body = json({ ...planned, policyRevision: 2 });
    expect(outcome(lines(patch(7, { responseBody: body })))).toEqual(rejected('unknown-revision'));
  });

  it('rejects an explanation mixing two states', () => {
    const mixed = json(limit(70, 3, 50));
    expect(outcome(lines(patch(8, { responseBody: mixed })))).toEqual(rejected('read-mismatch'));
  });

  it('rejects a number that only rounds to the right value', () => {
    const body = json(overridden).replace('"value":70,', '"value":70.0000000000000000001,');
    expect(outcome(lines(patch(8, { responseBody: body })))).toEqual(rejected('read-shape'));
  });

  it('rejects an actor or reason in a read response', () => {
    const body = json({ ...overridden, actor: 'alice' });
    expect(outcome(lines(patch(8, { responseBody: body })))).toEqual(rejected('leak'));
  });

  it('rejects a wrong error shape and a wrong status', () => {
    const extra = json({
      error: { code: 'account_not_found', message: 'no', details: { id: 'x' } },
    });
    expect(outcome(lines(patch(10, { responseBody: extra })))).toEqual(rejected('error-shape'));
    expect(outcome(lines(patch(10, { status: 200 })))).toEqual(rejected('status-mismatch'));
  });

  it('rejects a wrong acknowledgement', () => {
    const response = json({
      changed: true,
      entry: { capabilityKey: 'portfolios.max', value: 61, revision: 1 },
      policyRevision: 1,
    });
    expect(outcome(lines(patch(2, { responseBody: response })))).toEqual(
      rejected('write-mismatch'),
    );
  });

  it('rejects a wrong mutation even where history and state agree', () => {
    const scenario = passing();
    scenario.history = scenario.history.map((row) =>
      row.id === 1 ? { ...row, after: '{"value":61}' } : row,
    );
    scenario.current = scenario.current.map((row) =>
      row.revision === 1 ? { ...row, value: '61' } : row,
    );
    expect(outcome(lines(scenario))).toEqual(rejected('final-state-mismatch', 'history-mismatch'));
  });

  it('rejects missing and extra history', () => {
    const missing = passing();
    missing.history = missing.history.slice(0, 1);
    expect(outcome(lines(missing))).toEqual(rejected('history-missing'));

    const extra = passing();
    const last = extra.history[1];
    if (last !== undefined) extra.history.push({ ...last, id: 4 });
    expect(outcome(lines(extra))).toEqual(rejected('history-extra'));
  });

  it('rejects a seeded entry that differs from the manifest', () => {
    const scenario = passing();
    scenario.current = scenario.current.map((row) =>
      row.subjectId === 'free' ? { ...row, value: '1' } : row,
    );
    expect(outcome(lines(scenario))).toEqual(rejected('seed-mismatch'));
  });

  it('calls a dropped response invalid evidence', () => {
    const dropped = { end: null, status: null, responseBody: null };
    expect(outcome(lines(patch(9, dropped)))).toEqual(invalid('dropped-response', 'unchecked'));
    // A write with no response also leaves every later read undecidable.
    expect(outcome(lines(patch(2, dropped)))).toEqual(invalid('dropped-response', 'unchecked'));
  });

  it('calls a server error invalid evidence', () => {
    const error = { code: 'storage_unavailable', message: 'x', details: {} };
    const scenario = patch(9, { status: 503, responseBody: json({ error }) });
    expect(outcome(lines(scenario))).toEqual(invalid('server-error'));
  });

  it('calls missing records invalid evidence', () => {
    const scenario = passing();
    const count = scenario.requests.length;
    scenario.requests = scenario.requests.filter((item) => item.seq !== 9);
    expect(outcome(lines(scenario, count))).toEqual(invalid('missing-records'));

    const truncated = lines(passing()).split('\n').slice(0, -1).join('\n');
    expect(outcome(truncated)).toEqual(invalid('missing-records'));

    const undeclared = lines(passing()).replace(/,"requestCount":\d+/, '');
    expect(outcome(undeclared)).toEqual(invalid('missing-records'));
  });

  it.each<[string, (scenario: Scenario) => void]>([
    ['missing', (scenario) => delete scenario.header['clock']],
    ['another source', (s) => (s.header['clock'] = { source: 'Date.now', unit: 'ns' })],
    ['another unit', (s) => (s.header['clock'] = { ...TRACE_CLOCK, unit: 'ms' })],
    ['a fractional stamp', (s) => s.requests.push(read(11, 'a', 'b', [1.5, 2], {}))],
    ['end before start', (s) => s.requests.push(read(11, 'a', 'b', [9, 8], {}))],
  ])('calls a bad clock invalid evidence: %s', (_name, spoil) => {
    const scenario = passing();
    spoil(scenario);
    expect(outcome(lines(scenario))).toEqual(invalid('clock'));
  });

  it('calls another manifest or overlapping writes invalid evidence', () => {
    const scenario = passing();
    scenario.header['manifestSha256'] = '0'.repeat(64);
    expect(outcome(lines(scenario))).toEqual(invalid('manifest'));
    expect(outcome(lines(patch(6, { start: '199' })))).toEqual(invalid('writer-not-serialized'));
  });
});

describe('checker command line', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'trace-check-'));
  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const cli = fileURLToPath(new URL('../../benchmarks/checker/cli.ts', import.meta.url));

  it.each<[string, number, () => string]>([
    ['pass', 0, () => lines(passing())],
    ['correctness failure', 1, () => lines(patch(5, { responseBody: json(before) }))],
    ['invalid evidence', 3, () => 'not a trace'],
  ])('exits for %s with %i', (name, code, text) => {
    const file = path.join(directory, `${String(code)}.jsonl`);
    writeFileSync(file, text());
    const run = spawnSync(process.execPath, [
      cli,
      file,
      '--manifest',
      manifestPath,
      '--actors',
      'alice',
    ]);
    expect(run.status).toBe(code);
  });

  it('exits 3, never 1, when a file cannot be read', () => {
    const run = spawnSync(process.execPath, [cli, 'absent', '--manifest', manifestPath]);
    expect(run.status).toBe(3);
  });
});
