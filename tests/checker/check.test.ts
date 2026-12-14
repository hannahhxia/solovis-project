/**
 * Every-read checks and real-time order (M5-T04; D6, D14, O26), on the
 * synthetic trace in `scenario.ts`. Each rejection asserts the exact set of
 * finding codes, so it cannot pass for another reason.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { checkTrace } from '../../benchmarks/checker/check.ts';
import type { ScheduledRequest } from '../../benchmarks/checker/schedule.ts';
import { TRACE_CLOCK } from '../../benchmarks/checker/trace.ts';
import {
  ACTORS,
  before,
  inherited,
  invalid,
  json,
  lines,
  manifestPath,
  manifestText,
  outcome,
  OVERRIDE_PATH,
  overridden,
  passed,
  passing,
  patch,
  planned,
  PLAN_PATH,
  read,
  rejected,
  revoked,
  type Scenario,
  write,
} from './scenario.ts';

const without = (scenario: Scenario, ...seqs: number[]) => {
  scenario.requests = scenario.requests.filter(({ seq }) => !seqs.includes(seq));
  return scenario;
};
const bodyOf = (seq: number, body: unknown) => patch(seq, { responseBody: json(body) });
const textOf = (seq: number, text: string) => patch(seq, { responseBody: text });

/** The schedule the passing trace was captured against, and the trace. */
function scheduled() {
  const scenario = passing();
  scenario.requests = scenario.requests.map((request) => ({ ...request, due: request.start }));
  const schedule: ScheduledRequest[] = scenario.requests.map((request) => {
    let intent = null;
    if (request.method !== 'GET') {
      const { expectedRevision: _, ...fields } = JSON.parse(request.requestBody ?? '') as {
        expectedRevision: unknown;
      };
      intent = fields;
    }
    const { seq, method, path: route, actor, start } = request;
    return { seq, method, path: route, actor, intent, due: start };
  });
  return { scenario, schedule };
}

describe('a passing trace', () => {
  it('checks every request, over gaps, overlaps, removals and re-creations', () => {
    const report = checkTrace(lines(passing()), manifestText, { actors: ACTORS });
    expect(report.findings).toEqual([]);
    expect(report.verdict).toBe('pass');
    expect(report.scheduleChecked).toBe(false);
    expect(report.counts).toEqual({
      reads: 13,
      writes: 8,
      checkedReads: 13,
      checkedWrites: 8,
      unchecked: 0,
      overlappingReads: 3,
      changes: 6,
    });
  });

  it('accepts records in any order', () => {
    for (const step of [1, 2, 4, 5, 8]) {
      const scenario = passing();
      const all = scenario.requests;
      // Each step is coprime with the count, so this is a permutation; then reversed.
      scenario.requests = all.map((_, i) => all[(i * step) % all.length] as (typeof all)[number]);
      expect(new Set(scenario.requests).size).toBe(all.length);
      expect(outcome(scenario)).toEqual(passed);
      scenario.requests.reverse();
      expect(outcome(scenario)).toEqual(passed);
    }
  });

  it('passes with its arrival schedule, removals included', () => {
    const { scenario, schedule } = scheduled();
    const report = checkTrace(lines(scenario), manifestText, { actors: ACTORS, schedule });
    expect(report.findings).toEqual([]);
    expect(report.scheduleChecked).toBe(true);
  });

  it('rejects a dropped record even if the trace footer was shortened to match', () => {
    const { scenario, schedule } = scheduled();
    without(scenario, 9);
    const report = checkTrace(lines(scenario), manifestText, { actors: ACTORS, schedule });
    expect(report.verdict).toBe('invalid-evidence');
    expect(report.findings.map(({ code }) => code)).toEqual(['missing-records']);
  });

  it('never infers an allowed actor from the acknowledgement or history', () => {
    expect(checkTrace(lines(passing()), manifestText).verdict).not.toBe('pass');
  });
});

describe('real-time order', () => {
  it('treats equal stamps as concurrent, in both directions', () => {
    // Starts exactly at the acknowledgement: the old state is still legal.
    const atAck = without(patch(5, { start: '200', responseBody: json(before) }), 3);
    // Ends exactly at the invocation: the new state is already legal.
    const atInvocation = without(patch(1, { end: '100', responseBody: json(planned) }), 4);
    // Starts exactly when an earlier read completed: neither precedes the other.
    const together = patch(4, { start: '160' });
    for (const scenario of [atAck, atInvocation, together]) {
      expect(outcome(scenario)).toEqual(passed);
    }
  });

  it('uses capture event order to distinguish a stale read at an equal timestamp', () => {
    function withOrder(ackFirst: boolean) {
      const scenario = without(patch(5, { start: '200', responseBody: json(before) }), 3);
      const events = scenario.requests
        .flatMap(({ seq, start, end }) =>
          end === null
            ? []
            : [
                { seq, name: 'startEvent', stamp: Number(start) },
                { seq, name: 'endEvent', stamp: Number(end) },
              ],
        )
        .sort((a, b) =>
          a.stamp === b.stamp ? (ackFirst ? a.seq - b.seq : b.seq - a.seq) : a.stamp - b.stamp,
        );
      events.forEach(({ seq, name }, index) => patch(seq, { [name]: index }, scenario));
      return outcome(scenario);
    }
    expect(withOrder(true)).toEqual(rejected('stale'));
    expect(withOrder(false)).toEqual(passed);
  });

  it.each<[string, (scenario: ReturnType<typeof passing>) => void]>([
    ['a repeated event number', (s) => patch(1, { startEvent: 0 }, s)],
    ['completion numbered before invocation', (s) => patch(0, { startEvent: 1, endEvent: 0 }, s)],
  ])('rejects %s', (_name, spoil) => {
    const scenario = passing();
    scenario.requests
      .flatMap(({ seq, start, end }) => [
        { seq, name: 'startEvent', stamp: Number(start) },
        { seq, name: 'endEvent', stamp: Number(end) },
      ])
      .sort((a, b) => a.stamp - b.stamp)
      .forEach(({ seq, name }, index) => patch(seq, { [name]: index }, scenario));
    expect(outcome(scenario)).toEqual(passed);
    spoil(scenario);
    expect(outcome(scenario)).toEqual(invalid('clock'));
  });

  it('still reports a stale read when a later edit was never sent', () => {
    const scenario = patch(8, { responseBody: json(planned) });
    scenario.requests
      .flatMap(({ seq, start, end }) => [
        { seq, name: 'startEvent', stamp: Number(start) },
        { seq, name: 'endEvent', stamp: Number(end) },
      ])
      .sort((a, b) => a.stamp - b.stamp)
      .forEach(({ seq, name }, index) => patch(seq, { [name]: index }, scenario));
    const unsent = write(99, 'PUT', PLAN_PATH, [970, 980], 'alice', { value: 1 }, 200, {});
    scenario.requests.push({
      ...unsent,
      end: null,
      status: null,
      cacheControl: null,
      responseBody: null,
      failure: 'deadline',
    });
    expect(outcome(scenario)).toEqual(invalid('dropped-response', 'stale', 'unchecked'));
  });

  it.each<[string, number, unknown]>([
    ['the first edit', 5, before],
    ['an override removal', 12, overridden],
    ['a re-creation', 14, inherited(60, 4)],
    ['a plan re-creation', 20, revoked(60, 7)],
  ])('rejects a stale read after %s was acknowledged', (_name, seq, body) => {
    expect(outcome(bodyOf(seq, body))).toEqual(rejected('stale'));
  });

  it('rejects a revision from a write not yet invoked', () => {
    expect(outcome(bodyOf(1, planned))).toEqual(rejected('future'));
    expect(outcome(bodyOf(8, inherited(60, 4)))).toEqual(rejected('future'));
    // One tick before the invocation the new state could not exist.
    expect(outcome(patch(1, { end: '99', responseBody: json(planned) }))).toEqual(
      rejected('future'),
    );
  });

  it('rejects a read older than one that completed before it began', () => {
    // Both reads overlap the first write, so only read/read order forbids this.
    expect(outcome(patch(4, { start: '161' }))).toEqual(rejected('regression'));
    // Order follows time, whatever order the records are written in.
    const reversed = patch(4, { start: '170' });
    reversed.requests.reverse();
    expect(outcome(reversed)).toEqual(rejected('regression'));
  });

  it('remembers the newest completed read, not only the last one', () => {
    const scenario = passing();
    scenario.requests.push(
      read(21, 'acct_000001', 'portfolios.max', [120, 165], before),
      read(22, 'acct_000001', 'portfolios.max', [170, 175], before),
    );
    expect(outcome(scenario)).toEqual(rejected('regression'));
  });

  it('holds later reads to the first one that completed', () => {
    // With no earlier reads, read 3 is the first to complete.
    expect(outcome(without(patch(4, { start: '161' }), 0, 1))).toEqual(rejected('regression'));
  });

  it('rejects a revision that was never committed', () => {
    expect(outcome(bodyOf(12, inherited(60, 5)))).toEqual(rejected('future'));
    expect(outcome(bodyOf(8, { ...overridden, policyRevision: 2 }))).toEqual(rejected('stale'));
    // Between the bounds: a read overlapping the edit that committed revision 3.
    expect(outcome(bodyOf(7, { ...planned, policyRevision: 2 }))).toEqual(
      rejected('unknown-revision'),
    );
  });
});

describe('every response body', () => {
  it.each<[string, object]>([
    ['another account', { accountId: 'acct_000002' }],
    ['another capability', { capability: 'sso' }],
    ['another type', { type: 'enum' }],
    ['a truthy allowed', { allowed: 1 }],
    ['a denial', { allowed: false }],
    ['a value as text', { value: '70' }],
    ['another value', { value: 71 }],
    ['another source', { explanation: { ...overridden.explanation, source: 'plan' } }],
    ['another plan', { explanation: { ...overridden.explanation, plan: { id: 'free' } } }],
    [
      'no plan grant',
      { explanation: { ...overridden.explanation, plan: { id: 'pro', grant: null } } },
    ],
    ['no override', { explanation: { ...overridden.explanation, override: null } }],
    ['an extra field', { note: 'x' }],
    ['a missing field', { type: undefined }],
  ])('rejects %s', (_name, change) => {
    expect(outcome(bodyOf(8, { ...overridden, ...change }))).toEqual(rejected('read-mismatch'));
  });

  it('compares reads made before the first edit too', () => {
    for (const seq of [0, 1]) {
      expect(outcome(bodyOf(seq, { ...before, value: 51 }))).toEqual(rejected('read-mismatch'));
    }
  });

  it('rejects an explanation mixing two states', () => {
    const mixed = {
      ...overridden,
      explanation: { ...overridden.explanation, plan: { id: 'pro', grant: { value: 50 } } },
    };
    expect(outcome(bodyOf(8, mixed))).toEqual(rejected('read-mismatch'));
  });

  it.each<[string, string]>([
    ['a fraction', '"value":70.5,'],
    ['an integer beyond the safe range', '"value":9007199254740992,'],
    ['a number that only rounds to the right value', '"value":70.0000000000000000001,'],
    ['an exponent', '"value":7e1,'],
    ['a repeated key', '"value":1,"value":70,'],
    ['a repeated key spelled with an escape', '"valu\\u0065":1,"value":70,'],
  ])('rejects %s', (_name, replacement) => {
    const text = json(overridden).replace('"value":70,', replacement);
    expect(outcome(textOf(8, text))).toEqual(rejected('read-shape'));
  });

  it('accepts colons, quotes and braces inside strings', () => {
    const error = { code: 'account_not_found', message: 'a "b": {c}\\', details: {} };
    expect(outcome(bodyOf(10, { error }))).toEqual(passed);
  });

  it.each<[string, unknown]>([
    ['text', '70'],
    ['null', null],
    ['a negative number', -1],
    ['absent', undefined],
  ])('rejects a policy revision that is %s', (_name, policyRevision) => {
    expect(outcome(bodyOf(8, { ...overridden, policyRevision }))).toEqual(rejected('read-shape'));
  });

  it('rejects a response that is not JSON', () => {
    expect(outcome(textOf(8, 'oops'))).toEqual(rejected('read-shape'));
  });

  it('rejects an actor or reason in a read response', () => {
    expect(outcome(bodyOf(8, { ...overridden, actor: 'alice' }))).toEqual(rejected('leak'));
    const nested = { ...overridden, explanation: { ...overridden.explanation, reason: null } };
    expect(outcome(bodyOf(8, nested))).toEqual(rejected('leak'));
  });

  it.each(['alice', 'bob', 'contract ended', 'raise limit'])(
    'rejects an error message that repeats %s',
    (text) => {
      const error = { code: 'account_not_found', message: `seen: ${text}`, details: {} };
      expect(outcome(bodyOf(10, { error }))).toEqual(rejected('leak'));
    },
  );

  const failing = (message: string, scenario = passing(), status = 404) =>
    patch(
      10,
      {
        status,
        responseBody: json({ error: { code: 'account_not_found', message, details: {} } }),
      },
      scenario,
    );

  it('searches only error responses, and only for text long enough not to be chance', () => {
    // A successful read is compared exactly instead.
    expect(outcome(bodyOf(8, { ...overridden, accountId: 'alice' }))).toEqual(
      rejected('read-mismatch'),
    );
    const reasoned = (reason: string) =>
      patch(16, { requestBody: json({ effect: 'revoke', expectedRevision: 7, reason }) });
    expect(outcome(failing('the default', reasoned('default')))).toEqual(passed);
    // Only the whole name or reason counts.
    expect(outcome(failing('lice alic efault', reasoned('defaults')))).toEqual(passed);
    expect(outcome(failing('at defaults', reasoned('defaults')))).toEqual(rejected('leak'));
    expect(outcome(failing('untrimmed default', reasoned('   default   ')))).toEqual(passed);
  });

  it('searches for an actor the trace sent, even one that is not configured', () => {
    const scenario = passing();
    const refusal = {
      error: {
        code: 'validation_failed',
        message: 'no',
        details: { outcome: 'not_committed', issues: [{ path: '/', message: 'bad' }] },
      },
    };
    const sent = (actor: string) =>
      write(21, 'PUT', PLAN_PATH, [970, 980], actor, {}, 400, refusal);
    scenario.requests.push(sent('mallory'));
    expect(outcome(failing('by mallory', scenario))).toEqual(rejected('leak'));
    // An empty header names nobody.
    scenario.requests.splice(-1, 1, sent(''));
    expect(outcome(scenario)).toEqual(passed);
  });

  it('searches from status 400, and calls 500 a server error', () => {
    const route = '/v1/accounts/acct_000001/entitlements/NO';
    const issues = [{ path: '/capabilityKey', message: 'bad' }];
    const error = { code: 'validation_failed', message: 'alice', details: { issues } };
    const scenario = patch(10, { path: route, status: 400, responseBody: json({ error }) });
    expect(outcome(scenario)).toEqual(rejected('leak'));
    expect(outcome(patch(9, { status: 500, responseBody: '{}' }))).toEqual(invalid('server-error'));
  });

  it('searches error text for reasons as they appear in JSON', () => {
    const scenario = patch(13, {
      requestBody: json({ effect: 'revoke', expectedRevision: null, reason: 'the "old" deal' }),
    });
    const reason = 'the "old" deal';
    scenario.history = scenario.history.map((row) => (row.id === 7 ? { ...row, reason } : row));
    scenario.pages = scenario.pages.map((page) =>
      typeof page === 'string'
        ? page
        : {
            ...page,
            items: page.items.map((entry) => (entry['id'] === 7 ? { ...entry, reason } : entry)),
          },
    );
    expect(outcome(scenario)).toEqual(passed);
    const error = { code: 'account_not_found', message: 'the "old" deal', details: {} };
    patch(10, { responseBody: json({ error }) }, scenario);
    expect(outcome(scenario)).toEqual(rejected('leak'));
  });

  it('rejects a wrong error shape and a wrong status', () => {
    const error = { code: 'account_not_found', message: 'no', details: {} };
    for (const body of [
      { error: { ...error, details: { id: 'x' } } },
      { error: { ...error, code: 'capability_not_found' } },
      { error: { ...error, message: '' } },
      { error: { ...error, message: 1 } },
      { error: { ...error, stack: 'x' } },
      { error, extra: true },
    ]) {
      expect(outcome(bodyOf(10, body))).toEqual(rejected('error-shape'));
    }
    expect(outcome(patch(10, { status: 200 }))).toEqual(rejected('status-mismatch'));
    expect(outcome(patch(8, { status: 201 }))).toEqual(rejected('status-mismatch'));
    expect(outcome(patch(8, { status: 404 }))).toEqual(rejected('status-mismatch'));
  });

  it('checks the status of an unknown capability and a malformed identifier', () => {
    const answer = (route: string, status: number, error: object) =>
      patch(10, { path: route, status, responseBody: json({ error }) });
    const unknown = { code: 'capability_not_found', message: 'no', details: {} };
    expect(outcome(answer('/v1/accounts/acct_999999/entitlements/none', 404, unknown))).toEqual(
      passed,
    );
    const issue = { path: '/capabilityKey', message: 'bad' };
    const malformed = {
      code: 'validation_failed',
      message: 'no',
      details: { issues: [issue] },
    };
    const route = '/v1/accounts/acct_000001/entitlements/NO';
    expect(outcome(answer(route, 400, malformed))).toEqual(passed);
    const padded = [{ ...issue, value: 'x' }];
    const oneBad = [issue, { path: '/a' }];
    for (const issues of [[], 'x', [{ path: '/a' }], [{ path: 1, message: 'x' }], padded, oneBad]) {
      const spoiled = { ...malformed, details: { issues } };
      expect(outcome(answer(route, 400, spoiled))).toEqual(rejected('error-shape'));
    }
    const numeric = { ...malformed, details: { issues: [{ path: '/a', message: 1 }] } };
    expect(outcome(answer(route, 400, numeric))).toEqual(rejected('error-shape'));
  });

  it.each([5, 2, 10])('requires request %i to be marked no-store', (seq) => {
    for (const cacheControl of [null, 'no-cache', 'no-store, max-age=1']) {
      expect(outcome(patch(seq, { cacheControl }))).toEqual(rejected('cache-control'));
    }
  });
});

describe('invalid evidence', () => {
  it('labels findings, says where they are, and counts nothing it could not read', () => {
    const check = (text: string) => checkTrace(text, manifestText, { actors: ACTORS });
    const none = { end: null, status: null, responseBody: null, cacheControl: null };
    const dropped = patch(9, { ...none, failure: 'transport' });
    patch(5, { responseBody: json(before) }, dropped);
    patch(10, { method: 'PUT' }, dropped);
    const kinds = check(lines(dropped)).findings.map(({ kind, code }) => [code, kind]);
    expect(Object.fromEntries(kinds)).toEqual({
      'dropped-response': 'evidence',
      'unsupported-request': 'evidence',
      unchecked: 'evidence',
      stale: 'correctness',
    });
    const unreadable = check(lines(patch(1, { method: 'HEAD' })));
    // Line 1 is the header, 2 the initial state, 3 the warm-up read.
    expect(unreadable.findings.map(({ message }) => message)).toEqual([
      expect.stringMatching(/^line 4: /),
    ]);
    expect(Object.values(unreadable.counts)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it.each(['queue-full', 'deadline', 'transport', 'malformed'])(
    'calls a %s read unchecked, not correct',
    (failure) => {
      const none = { end: null, status: null, responseBody: null, cacheControl: null };
      expect(outcome(patch(9, { ...none, failure }))).toEqual(
        invalid('dropped-response', 'unchecked'),
      );
      // Even if a response was kept with the record.
      expect(outcome(patch(9, { failure }))).toEqual(invalid('dropped-response', 'unchecked'));
    },
  );

  it('cannot judge anything after a write with no usable response', () => {
    for (const fields of [
      { end: null, status: null, responseBody: null, cacheControl: null, failure: 'transport' },
      { failure: 'malformed' },
    ]) {
      // The later writes and the reads after it are unchecked too.
      const report = checkTrace(lines(patch(13, fields)), manifestText, { actors: ACTORS });
      expect(report.counts).toMatchObject({ checkedWrites: 3, checkedReads: 10, unchecked: 8 });
      expect(report.findings.map(({ code }) => code)).toEqual(['dropped-response', 'unchecked']);
    }
  });

  it('does not judge a read that completed as the lost write began, or after', () => {
    const judged = (end: string) => {
      const scenario = patch(12, { end }, patch(13, { failure: 'transport' }));
      return checkTrace(lines(scenario), manifestText, { actors: ACTORS }).counts.checkedReads;
    };
    expect(judged('699')).toBe(10);
    expect(judged('700')).toBe(9);
  });

  it('calls a server error invalid evidence', () => {
    const error = { code: 'storage_unavailable', message: 'x', details: {} };
    expect(outcome(patch(9, { status: 503, responseBody: json({ error }) }))).toEqual(
      invalid('server-error'),
    );
  });

  it('calls missing records invalid evidence', () => {
    const scenario = without(passing(), 9);
    expect(outcome(lines(scenario, passing().requests.length))).toEqual(invalid('missing-records'));
    const truncated = lines(passing()).split('\n').slice(0, -1).join('\n');
    expect(outcome(truncated)).toEqual(invalid('missing-records'));
    expect(outcome(lines(passing()).split('\n').slice(0, 1).join('\n'))).toEqual(
      invalid('missing-records'),
    );
    expect(outcome('')).toEqual(invalid('missing-records'));
    const undeclared = lines(passing()).replace(/,"requestCount":\d+/, '');
    expect(outcome(undeclared)).toEqual(invalid('missing-records'));
    const empty = passing();
    empty.requests = [];
    empty.history = [];
    empty.current = empty.initial.current;
    empty.pages = [{ items: [], nextBefore: null }];
    expect(outcome(empty)).toEqual(invalid('missing-records'));
  });

  it('accepts a response stamped the moment its request was sent', () => {
    expect(outcome(patch(1, { end: '10' }))).toEqual(passed);
  });

  it.each<[string, (scenario: Scenario) => void]>([
    ['missing', (scenario) => delete scenario.header['clock']],
    ['another source', (s) => (s.header['clock'] = { source: 'Date.now', unit: 'ns' })],
    ['another unit', (s) => (s.header['clock'] = { ...TRACE_CLOCK, unit: 'ms' })],
    ['an unknown field', (s) => (s.header['clock'] = { ...TRACE_CLOCK, offset: 1 })],
    ['a fractional start', (s) => patch(1, { start: '1.5' }, s)],
    ['a numeric start', (s) => patch(1, { start: 10 }, s)],
    ['a fractional end', (s) => patch(1, { end: '20.5' }, s)],
    ['end before start', (s) => patch(1, { end: '9' }, s)],
    ['end before start on a failed record', (s) => patch(1, { end: '9', failure: 'deadline' }, s)],
    ['no window', (s) => (s.window = undefined)],
    ['a numeric window', (s) => (s.window = { start: 5, end: '1000' })],
    ['a window without an end', (s) => (s.window = { start: '5' })],
    ['an empty window', (s) => (s.window = { start: '5', end: '5' })],
  ])('calls a bad clock invalid evidence: %s', (_name, spoil) => {
    const scenario = passing();
    spoil(scenario);
    expect(outcome(scenario)).toEqual(invalid('clock'));
  });

  it.each<[string, object]>([
    ['no phase', { phase: undefined }],
    ['another phase', { phase: 'drain' }],
    ['another method', { method: 'DELETE' }],
    ['no cache-control field', { cacheControl: undefined }],
    ['a numeric cache-control', { cacheControl: 1 }],
    ['a null failure', { failure: null }],
    ['an unknown failure', { failure: 'slow' }],
    ['no response and no failure', { end: null, status: null, responseBody: null }],
    ['no end and no failure', { end: null }],
    ['no status and no failure', { status: null }],
    ['no body and no failure', { responseBody: null }],
    ['a text status', { status: '200' }],
    ['a text seq', { seq: '9' }],
    ['a numeric path', { path: 1 }],
    ['a numeric actor', { actor: 1 }],
    ['an object request body', { requestBody: {} }],
    ['an object response body', { responseBody: {}, failure: 'malformed' }],
    ['a repeated seq', { seq: 8 }],
  ])('calls a request record with %s unreadable', (_name, fields) => {
    expect(outcome(patch(9, fields))).toEqual(invalid('trace'));
  });

  it('calls a malformed file unreadable', () => {
    const [header = '', initial = '', ...rest] = lines(passing()).split('\n');
    const final = rest.at(-1) ?? '';
    for (const text of [
      'not a trace',
      '[]',
      'null',
      [header, initial, ...rest.slice(0, -1), final.replace('"kind":"final"', '"kind":"end"')].join(
        '\n',
      ),
      [header.replace('"version":2', '"version":1'), initial, ...rest].join('\n'),
      [header.replace('"kind":"header"', '"kind":"other"'), initial, ...rest].join('\n'),
      [header, ...rest].join('\n'),
      [header, initial.replace('"kind":"initial"', '"kind":"first"'), ...rest].join('\n'),
      [header, initial.replace('"current":[', '"current":[null,'), ...rest].join('\n'),
      [header, header, ...rest].join('\n'),
      [header, initial, initial, ...rest].join('\n'),
      [header, initial, ...rest, rest[0]].join('\n'),
      [header, initial, ...rest, final].join('\n'),
    ]) {
      expect(outcome(text)).toEqual(invalid('trace'));
    }
  });

  it.each(['history', 'current', 'apiHistory'])(
    'calls a final record without %s unreadable',
    (field) => {
      const text = lines(passing()).replace(`"${field}":[`, `"${field}":0,"was":[`);
      // `current` also names the initial rows, so only the final one is spoiled.
      const [head = '', tail = ''] = lines(passing()).split('{"kind":"final"');
      const spoiled = tail.replace(`"${field}":[`, `"${field}":0,"was":[`);
      expect(text).not.toBe(lines(passing()));
      expect(outcome(`${head}{"kind":"final"${spoiled}`)).toEqual(invalid('trace'));
    },
  );

  it('calls rows that are not objects unreadable', () => {
    for (const field of ['history', 'current'] as const) {
      for (const row of [null, [], 'row']) {
        const spoiled = passing();
        (spoiled[field] as unknown[]).push(row);
        expect(outcome(spoiled)).toEqual(invalid('trace'));
      }
    }
  });

  it('calls another manifest or overlapping writes invalid evidence', () => {
    const scenario = passing();
    scenario.header['manifestSha256'] = '0'.repeat(64);
    expect(outcome(scenario)).toEqual(invalid('manifest'));
    expect(checkTrace(lines(passing()), '{}').findings.map(({ code }) => code)).toEqual([
      'manifest',
    ]);
    expect(outcome(patch(16, { start: '839' }))).toEqual(invalid('writer-not-serialized'));
    // Sent exactly as the previous reply arrived is still one at a time.
    expect(outcome(patch(16, { start: '840' }))).toEqual(passed);
  });

  it('keeps warm-up to reads that finish before the window', () => {
    // Exactly at the window edge is allowed, on both sides.
    expect(outcome(patch(0, { end: '5' }))).toEqual(passed);
    expect(outcome(patch(1, { start: '5' }))).toEqual(passed);
    expect(outcome(patch(0, { end: '6' }))).toEqual(invalid('phase'));
    expect(outcome(patch(1, { start: '4' }))).toEqual(invalid('phase'));
    expect(outcome(patch(16, { phase: 'warmup' }))).toEqual(invalid('phase'));
    // A warm-up read with no response still has to have been sent in time.
    const late = { phase: 'warmup', failure: 'deadline', end: null };
    expect(outcome(patch(9, late))).toEqual(invalid('dropped-response', 'phase', 'unchecked'));
    expect(outcome(patch(0, { failure: 'deadline', end: null }))).toEqual(
      invalid('dropped-response', 'unchecked'),
    );
  });

  it('keeps writes out of warm-up even when they finish in time', () => {
    // A no-op before the first read changes nothing, so only the phase is wrong.
    const scenario = passing();
    const noop = write(
      21,
      'PUT',
      PLAN_PATH,
      [3, 4],
      null,
      { value: 50, expectedRevision: 0 },
      200,
      {
        changed: false,
        entry: { capabilityKey: 'portfolios.max', value: 50, revision: 0 },
        policyRevision: 0,
      },
    );
    scenario.requests.push({ ...noop, start: '5', end: '6' });
    expect(outcome(scenario)).toEqual(passed);
    scenario.requests.splice(-1, 1, { ...noop, phase: 'warmup' });
    expect(outcome(scenario)).toEqual(invalid('phase'));
  });

  it.each<[number, string, string]>([
    [9, 'GET', '/v1/plans'],
    [16, 'PUT', `${OVERRIDE_PATH}/remove`],
    [16, 'POST', OVERRIDE_PATH],
    [16, 'POST', `${OVERRIDE_PATH}/delete`],
    [16, 'PUT', '/v1/accounts/acct_000001/entitlements/portfolios.max'],
    [16, 'POST', '/v1/accounts/acct_000001/entitlements/portfolios.max'],
    [9, 'GET', OVERRIDE_PATH],
  ])('does not check request %i as %s %s', (seq, method, route) => {
    expect(outcome(patch(seq, { method, path: route }))).toEqual(
      invalid('unchecked', 'unsupported-request'),
    );
  });
});

describe('checker command line', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'trace-check-'));
  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const cli = fileURLToPath(new URL('../../benchmarks/checker/cli.ts', import.meta.url));
  const file = (name: string, text: string) => {
    const target = path.join(directory, name);
    writeFileSync(target, text);
    return target;
  };
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args, '--manifest', manifestPath], { encoding: 'utf8' });

  it.each<[string, number, () => string]>([
    ['pass', 0, () => lines(passing())],
    ['correctness failure', 1, () => lines(bodyOf(5, before))],
    ['invalid evidence', 3, () => 'not a trace'],
  ])('exits for %s with %i', (name, code, text) => {
    const trace = file(`${name}.jsonl`, text());
    expect(run(trace, '--actors', ACTORS.join(','), '--diagnostic').status).toBe(code);
  });

  it('takes one trace, and no actors unless they are named', () => {
    const trace = file('one.jsonl', lines(passing()));
    expect(run(trace, trace, '--actors', ACTORS.join(','), '--diagnostic').status).toBe(3);
    expect(run(trace, '--diagnostic').status).toBe(1);
  });

  it('prints the findings by code, the first twenty in full', () => {
    const scenario = passing();
    scenario.requests = scenario.requests.map((request) => ({ ...request, cacheControl: null }));
    const trace = file('many.jsonl', lines(scenario));
    const output = run(trace, '--actors', ACTORS.join(','), '--diagnostic').stdout.trim();
    const [summary = '', ...shown] = output.split('\n');
    expect(JSON.parse(summary)).toMatchObject({ findings: { 'cache-control': 21 } });
    expect(shown).toHaveLength(21);
    expect(shown[20]).toBe('... 1 more');
    // Exactly twenty leave nothing to summarise.
    scenario.requests = scenario.requests.map((request) =>
      request.seq === 0 ? { ...request, cacheControl: 'no-store' } : request,
    );
    const twenty = file('twenty.jsonl', lines(scenario));
    const all = run(twenty, '--actors', ACTORS.join(','), '--diagnostic').stdout.trim();
    expect(all.split('\n')).toHaveLength(21);
    expect(all).not.toContain('more');
    const few = file('few.jsonl', lines(bodyOf(5, before)));
    expect(
      run(few, '--actors', ACTORS.join(','), '--diagnostic').stdout.trim().split('\n'),
    ).toHaveLength(2);
  });

  it('holds a trace to its schedule, and needs one unless diagnosing', () => {
    const { scenario, schedule } = scheduled();
    const trace = file('scheduled.jsonl', lines(scenario));
    const planFile = file('schedule.json', json(schedule));
    const actors = ['--actors', ACTORS.join(',')];
    const passedRun = run(trace, ...actors, '--schedule', planFile);
    expect(passedRun.status).toBe(0);
    expect(passedRun.stdout).toContain('"scheduleChecked":true');
    expect(run(trace, ...actors).status).toBe(3);
    const other = file('other.json', json(schedule.slice(1)));
    expect(run(trace, ...actors, '--schedule', other).status).toBe(3);
  });

  it('exits 3, never 1, when a file cannot be read', () => {
    const absent = run('absent', '--diagnostic');
    expect(absent.status).toBe(3);
    expect(absent.stderr).toContain('ENOENT');
  });

  it('says how to call it when an argument is missing', () => {
    for (const run_ of [
      run('--diagnostic'),
      spawnSync(process.execPath, [cli, 'absent', '--diagnostic'], { encoding: 'utf8' }),
    ]) {
      expect(run_.status).toBe(3);
      expect(run_.stderr).toMatch(/^usage: /);
    }
  });
});
