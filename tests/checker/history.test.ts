/**
 * Mutation, history and state checks (M5-T03; D5, D13 I3/I4, D14, O26), on the
 * synthetic trace in `scenario.ts`. Forged history, API pages, final rows and
 * acknowledgements are each spoiled on their own, and each rejection asserts
 * the exact set of finding codes.
 */
import { describe, expect, it } from 'vitest';
import { checkTrace } from '../../benchmarks/checker/check.ts';
import type { TraceCurrentRow, TraceHistoryRow } from '../../benchmarks/checker/trace.ts';
import {
  ACTORS,
  invalid,
  item,
  json,
  lines,
  manifestText,
  outcome,
  OVERRIDE_PATH,
  passed,
  passing,
  patch,
  PLAN_PATH,
  refusal,
  rejected,
  write,
  type Page,
  type Scenario,
} from './scenario.ts';

const spoil = (change: (scenario: Scenario) => void, scenario = passing()) => {
  change(scenario);
  return scenario;
};
const historyRow = (scenario: Scenario, id: number, fields: object | null) => {
  scenario.history = scenario.history.flatMap((row) =>
    row.id !== id ? [row] : fields === null ? [] : [{ ...row, ...fields }],
  );
};
const firstPage = (scenario: Scenario) => scenario.pages[0] as Page;
const apiItem = (scenario: Scenario, id: number, fields: object | null) => {
  const page = firstPage(scenario);
  page.items = page.items.flatMap((entry) =>
    entry['id'] !== id ? [entry] : fields === null ? [] : [{ ...entry, ...fields }],
  );
};
const ofPlan = (row: TraceCurrentRow) =>
  row.subjectId === 'pro' && row.capabilityKey === 'portfolios.max';
const ofOverride = (row: TraceCurrentRow) =>
  row.subjectId === 'acct_000001' && row.capabilityKey === 'portfolios.max';
const currentRow = (
  scenario: Scenario,
  match: (row: TraceCurrentRow) => boolean,
  fields: object | null,
) => {
  scenario.current = scenario.current.flatMap((row) =>
    !match(row) ? [row] : fields === null ? [] : [{ ...row, ...fields }],
  );
};
const extra: TraceHistoryRow = {
  id: 10,
  at: '2026-12-14T12:00:00.000Z',
  subjectKind: 'plan',
  subjectId: 'free',
  capabilityKey: 'sso',
  actor: null,
  operation: 'delete',
  before: '{"value":true}',
  after: null,
  reason: null,
};
const seeded = (row: TraceCurrentRow) =>
  row.subjectId === 'free' && row.capabilityKey === 'portfolios.max';

describe('initial state', () => {
  const rows = (change: (current: TraceCurrentRow[]) => TraceCurrentRow[]) => {
    const scenario = passing();
    scenario.initial.current = change(scenario.initial.current);
    return scenario;
  };
  const each = (fields: object) => (current: TraceCurrentRow[]) =>
    current.map((row) => (seeded(row) ? { ...row, ...fields } : row));

  it.each<[string, Scenario]>([
    ['another value', rows(each({ value: '1' }))],
    ['a value stored as text', rows(each({ value: '"0"' }))],
    ['a revision that is not 0', rows(each({ revision: 1 }))],
    ['an effect on a plan grant', rows(each({ effect: 'grant' }))],
    ['a missing row', rows((current) => current.filter((row) => !seeded(row)))],
    [
      'an extra row',
      rows((current) => [...current, { ...(current[0] as TraceCurrentRow), subjectId: 'x' }]),
    ],
    ['a repeated row', rows((current) => [...current, current[0] as TraceCurrentRow])],
    ['history before the first request', spoil((s) => (s.initial.historyCount = 1))],
  ])('rejects %s', (_name, scenario) => {
    expect(outcome(scenario)).toEqual(rejected('seed-mismatch'));
  });
});

describe('history', () => {
  it('rejects omitted history, in the database or through the API', () => {
    expect(outcome(spoil((s) => historyRow(s, 3, null)))).toEqual(rejected('history-missing'));
    expect(outcome(spoil((s) => apiItem(s, 3, null)))).toEqual(rejected('history-missing'));
    // The latest change of a key: the database no longer leads to its entry.
    expect(outcome(spoil((s) => historyRow(s, 9, null)))).toEqual(
      rejected('history-missing', 'invariant'),
    );
  });

  it('rejects extra history, in the database or through the API', () => {
    expect(outcome(spoil((s) => s.history.push(extra)))).toEqual(rejected('history-extra'));
    expect(outcome(spoil((s) => firstPage(s).items.unshift(item(extra))))).toEqual(
      rejected('history-extra'),
    );
  });

  it.each<[string, object]>([
    ['another actor', { actor: 'bob' }],
    ['no actor', { actor: null }],
    ['another subject kind', { subjectKind: 'account' }],
    ['another subject', { subjectId: 'free' }],
    ['another capability', { capabilityKey: 'sso' }],
    ['another operation', { operation: 'create' }],
    ['another reason', { reason: ' raise limit ' }],
    ['no reason', { reason: null }],
    ['another before', { before: { value: 51 } }],
    ['no before', { before: null }],
    ['an extra field', { note: 1 }],
  ])('rejects a record with %s', (_name, fields) => {
    const stored =
      'before' in fields && fields.before !== null ? { before: json(fields.before) } : fields;
    const database = outcome(spoil((s) => historyRow(s, 1, stored)));
    expect(database.codes).toContain('history-mismatch');
    const api = outcome(spoil((s) => apiItem(s, 1, fields)));
    expect(api).toEqual(rejected('history-mismatch'));
  });

  it('expects SQL or JSON null where an actor or reason was omitted', () => {
    for (const fields of [{ actor: '' }, { reason: '' }]) {
      expect(outcome(spoil((s) => historyRow(s, 4, fields)))).toEqual(rejected('history-mismatch'));
      expect(outcome(spoil((s) => apiItem(s, 4, fields)))).toEqual(rejected('history-mismatch'));
    }
    // A stored "null" is not SQL NULL.
    expect(outcome(spoil((s) => historyRow(s, 3, { before: 'null' })))).toEqual(
      rejected('history-mismatch'),
    );
  });

  it('rejects reused or disordered IDs', () => {
    const repeated = spoil((s) => s.history.splice(1, 0, s.history[0] as TraceHistoryRow));
    expect(outcome(repeated)).toEqual(rejected('history-order'));
    const swapped = spoil((s) => s.history.reverse());
    expect(outcome(swapped).codes).toContain('history-order');
    const zero = spoil((s) => s.history.unshift({ ...extra, id: 0 }));
    expect(outcome(zero).codes).toContain('history-order');
    const api = spoil((s) =>
      firstPage(s).items.push(firstPage(s).items.at(-1) as Record<string, unknown>),
    );
    expect(outcome(api)).toEqual(rejected('history-order', 'history-page'));
  });

  it('rejects a forged mutation even where history, API and state agree', () => {
    const forged = spoil((s) => {
      historyRow(s, 9, { after: '{"value":81}' });
      apiItem(s, 9, { after: { value: 81 } });
      currentRow(s, ofPlan, { value: '81' });
    });
    expect(outcome(forged)).toEqual(rejected('final-state-mismatch', 'history-mismatch'));
  });
});

describe('the history API contract', () => {
  /** The same history served as two pages of three. */
  function paged(change: (first: Page, second: Page) => void = () => undefined) {
    const scenario = passing();
    const { items } = firstPage(scenario);
    const first: Page = { items: items.slice(0, 3), nextBefore: 7 };
    const second: Page = { items: items.slice(3), nextBefore: null };
    change(first, second);
    scenario.pages = [first, second];
    return scenario;
  }

  it('accepts history spread over pages', () => {
    expect(outcome(paged())).toEqual(passed);
  });

  it.each<[string, (first: Page, second: Page) => void]>([
    ['a cursor that is not the last ID', (first) => (first.nextBefore = 8)],
    ['pages after the announced last one', (first) => (first.nextBefore = null)],
    [
      'a record served twice',
      (first, second) => second.items.unshift(first.items[2] as Record<string, unknown>),
    ],
  ] as [string, (first: Page, second: Page) => void][])('rejects %s', (_name, change) => {
    expect(outcome(paged(change)).codes).toContain('history-page');
  });

  it('says which page is wrong', () => {
    const scenario = paged((_first, second) => (second.nextBefore = 1));
    const report = checkTrace(lines(scenario), manifestText, { actors: ACTORS });
    expect(report.findings.map(({ message }) => message)).toEqual([
      expect.stringContaining('captured'),
    ]);
    const late = paged((_first, second) => (second.nextBefore = 2));
    const messages = checkTrace(lines(late), manifestText, { actors: ACTORS }).findings;
    expect(messages[0]?.message).toContain('page 2:');
  });

  it('rejects a further page that turns out to be empty', () => {
    const scenario = passing();
    firstPage(scenario).nextBefore = 1;
    scenario.pages.push({ items: [], nextBefore: null });
    expect(outcome(scenario)).toEqual(rejected('history-page'));
  });

  it('calls pages that were not captured invalid evidence', () => {
    const announced = spoil((s) => (firstPage(s).nextBefore = 1));
    expect(outcome(announced)).toEqual(invalid('missing-records'));
    const none = spoil((s) => (s.pages = []));
    expect(outcome(none)).toEqual(invalid('history-missing', 'missing-records'));
  });

  const all = () => firstPage(passing()).items;
  const text = (page: unknown) => (typeof page === 'string' ? page : json(page));

  it.each<[string, unknown]>([
    ['text that is not JSON', 'oops'],
    ['a page with an extra field', { items: all(), nextBefore: null, total: 6 }],
    ['a page without a cursor', { items: all() }],
    ['items that are not a list', { items: {}, nextBefore: null }],
    ['a repeated key', json({ items: all(), nextBefore: null }).replace('{', '{"nextBefore":1,')],
  ])('rejects %s', (_name, page) => {
    const scenario = spoil((s) => (s.pages = [text(page)]));
    expect(outcome(scenario)).toEqual(rejected('history-missing', 'history-page'));
  });

  it('rejects a page over the limit', () => {
    const filler = Array.from({ length: 95 }, (_, i) => item({ ...extra, id: 200 - i }));
    const over = spoil((s) => firstPage(s).items.unshift(...filler));
    expect(outcome(over)).toEqual(rejected('history-missing', 'history-page'));
    const full = spoil((s) => firstPage(s).items.unshift(...filler.slice(1)));
    expect(outcome(full)).toEqual(rejected('history-extra'));
  });

  it.each<[string, unknown]>([
    ['no timestamp', undefined],
    ['a number', 1_800_000_000_000],
    ['local time', '2026-12-14T12:00:00.000'],
    ['no milliseconds', '2026-12-14T12:00:00Z'],
    ['no such day', '2026-02-30T12:00:00.000Z'],
    ['nonsense', 'yesterday'],
  ])('rejects a record with %s', (_name, at) => {
    expect(outcome(spoil((s) => apiItem(s, 4, { at })))).toEqual(rejected('history-page'));
  });

  it('rejects an item that is not a record', () => {
    const scenario = spoil((s) => (firstPage(s).items as unknown[]).splice(2, 0, 5));
    expect(outcome(scenario)).toEqual(rejected('history-page'));
  });

  it('rejects an ID that is not a number', () => {
    const scenario = spoil((s) => apiItem(s, 4, { id: '4' }));
    expect(outcome(scenario)).toEqual(rejected('history-extra', 'history-missing', 'history-page'));
  });
});

describe('final state', () => {
  const unedited = (fields: object | null) => spoil((s) => currentRow(s, seeded, fields));

  it.each<[string, Scenario]>([
    ['another value', spoil((s) => currentRow(s, ofPlan, { value: '81' }))],
    ['a removed entry still present', spoil((s) => s.current.push(removedRow()))],
    ['a repeated row', spoil((s) => s.current.push(s.current.at(-1) as TraceCurrentRow))],
  ])('rejects %s on an edited key', (_name, scenario) => {
    expect(outcome(scenario).codes).toContain('final-state-mismatch');
  });

  function removedRow(): TraceCurrentRow {
    return {
      subjectKind: 'account',
      subjectId: 'acct_000001',
      capabilityKey: 'portfolios.max',
      effect: 'grant',
      value: '70',
      revision: 3,
    };
  }

  it('rejects a wrong effect, revision or presence on an edited key', () => {
    const wrongEffect = spoil((s) => currentRow(s, ofOverride, { effect: 'grant' }));
    expect(outcome(wrongEffect)).toEqual(rejected('final-state-mismatch', 'invariant'));
    const wrongRevision = spoil((s) => currentRow(s, ofPlan, { revision: 8 }));
    expect(outcome(wrongRevision)).toEqual(rejected('final-state-mismatch', 'invariant'));
    const missing = spoil((s) => currentRow(s, ofOverride, null));
    expect(outcome(missing)).toEqual(rejected('final-state-mismatch', 'invariant'));
    const valued = spoil((s) => currentRow(s, ofOverride, { value: '1' }));
    expect(outcome(valued)).toEqual(rejected('final-state-mismatch'));
  });

  it('rejects a change to an entry no edit touched', () => {
    expect(outcome(unedited({ value: '1' }))).toEqual(rejected('seed-mismatch'));
    expect(outcome(unedited(null))).toEqual(rejected('seed-mismatch'));
    const added = spoil((s) =>
      s.current.push({ ...(s.current[0] as TraceCurrentRow), subjectId: 'x' }),
    );
    expect(outcome(added)).toEqual(rejected('seed-mismatch'));
  });
});

/**
 * With the last write unanswered, the model cannot say what the database should
 * hold. It must still be whole: committed with its history, or not at all.
 */
describe('a write of unknown effect', () => {
  const lost = (change: (scenario: Scenario) => void = () => undefined) =>
    spoil(change, patch(19, { failure: 'transport' }));
  const unknown = invalid('dropped-response', 'unchecked');
  const plus = (...codes: string[]) => invalid('dropped-response', 'unchecked', ...codes);
  const rolledBack = (s: Scenario) => {
    historyRow(s, 9, null);
    apiItem(s, 9, null);
    currentRow(s, ofPlan, null);
  };

  it('accepts either a commit or a rollback', () => {
    expect(outcome(lost())).toEqual(unknown);
    expect(outcome(lost(rolledBack))).toEqual(unknown);
  });

  it('rejects history without its policy change', () => {
    const scenario = lost((s) => currentRow(s, ofPlan, null));
    expect(outcome(scenario)).toEqual(plus('invariant'));
  });

  it('rejects a policy change without its history', () => {
    const scenario = lost((s) => {
      historyRow(s, 9, null);
      apiItem(s, 9, null);
    });
    expect(outcome(scenario)).toEqual(plus('invariant'));
  });

  it('rejects history that leads elsewhere', () => {
    const scenario = lost((s) => {
      historyRow(s, 9, { after: '{"value":81}' });
      apiItem(s, 9, { after: { value: 81 } });
    });
    expect(outcome(scenario)).toEqual(plus('invariant'));
  });

  it('rejects a seeded revision 0 entry that has history', () => {
    const scenario = lost((s) => currentRow(s, ofPlan, { revision: 0 }));
    expect(outcome(scenario)).toEqual(plus('invariant'));
  });

  it('rejects an absent entry whose latest record is not a clean delete', () => {
    for (const fields of [{ operation: 'update' }, { after: '{"value":60}' }]) {
      const scenario = lost((s) => {
        rolledBack(s);
        historyRow(s, 8, fields);
        apiItem(s, 8, {
          ...fields,
          ...('after' in fields ? { after: { value: 60 } } : {}),
        });
      });
      expect(outcome(scenario)).toEqual(plus('invariant'));
    }
  });

  it('still holds the API to the database', () => {
    expect(outcome(lost((s) => apiItem(s, 3, null)))).toEqual(plus('history-missing'));
    expect(outcome(lost((s) => apiItem(s, 3, { actor: 'bob' })))).toEqual(plus('history-mismatch'));
    expect(outcome(lost((s) => firstPage(s).items.unshift(item(extra))))).toEqual(
      plus('history-extra'),
    );
    expect(outcome(lost((s) => s.history.push(s.history[0] as TraceHistoryRow)))).toEqual(
      plus('history-missing', 'history-order', 'invariant'),
    );
  });
});

/**
 * Three more changes: one seeded override is removed and another changed, and
 * the edited account ends on a granted override. None of these endings occurs in
 * the shorter scenario.
 */
function extended() {
  const scenario = passing();
  const sso = '/v1/accounts/acct_000002/overrides/sso';
  scenario.requests.push(
    write(21, 'POST', `${sso}/remove`, [970, 975], null, { expectedRevision: 0 }, 200, {
      changed: true,
      entry: null,
      policyRevision: 10,
    }),
    write(
      22,
      'PUT',
      OVERRIDE_PATH,
      [980, 985],
      null,
      { effect: 'grant', value: 5, expectedRevision: 7 },
      200,
      {
        changed: true,
        entry: { capabilityKey: 'portfolios.max', effect: 'grant', value: 5, revision: 11 },
        policyRevision: 11,
      },
    ),
    write(
      23,
      'PUT',
      '/v1/accounts/acct_000002/overrides/portfolios.max',
      [990, 995],
      null,
      { effect: 'grant', value: 101, expectedRevision: 0 },
      200,
      {
        changed: true,
        entry: { capabilityKey: 'portfolios.max', effect: 'grant', value: 101, revision: 12 },
        policyRevision: 12,
      },
    ),
  );
  const change = {
    at: '2026-12-14T12:00:00.000Z',
    subjectKind: 'account' as const,
    actor: null,
    reason: null,
  };
  const added: TraceHistoryRow[] = [
    {
      ...change,
      id: 10,
      subjectId: 'acct_000002',
      capabilityKey: 'sso',
      operation: 'delete',
      before: '{"effect":"revoke"}',
      after: null,
    },
    {
      ...change,
      id: 11,
      subjectId: 'acct_000001',
      capabilityKey: 'portfolios.max',
      operation: 'update',
      before: '{"effect":"revoke"}',
      after: '{"effect":"grant","value":5}',
    },
    {
      ...change,
      id: 12,
      subjectId: 'acct_000002',
      capabilityKey: 'portfolios.max',
      operation: 'update',
      before: '{"effect":"grant","value":100}',
      after: '{"effect":"grant","value":101}',
    },
  ];
  scenario.history.push(...added);
  firstPage(scenario).items.unshift(...added.map(item).reverse());
  const removedSeed = scenario.current.find(ofSso) as TraceCurrentRow;
  currentRow(scenario, ofSso, null);
  currentRow(scenario, ofOverride, { effect: 'grant', value: '5', revision: 11 });
  currentRow(
    scenario,
    (row) => row.subjectId === 'acct_000002' && row.capabilityKey === 'portfolios.max',
    { value: '101', revision: 12 },
  );
  return { scenario, removedSeed };
}
const ofSso = (row: TraceCurrentRow) =>
  row.subjectId === 'acct_000002' && row.capabilityKey === 'sso';

describe('removed and granted entries', () => {
  it('accepts them', () => {
    expect(outcome(extended().scenario)).toEqual(passed);
  });

  it('rejects a removed entry that is still there', () => {
    const { scenario, removedSeed } = extended();
    scenario.current.push(removedSeed);
    expect(outcome(scenario)).toEqual(rejected('final-state-mismatch', 'invariant'));
  });

  it('rejects a granted override stored with another value', () => {
    const { scenario } = extended();
    currentRow(scenario, ofOverride, { value: '6' });
    expect(outcome(scenario)).toEqual(rejected('final-state-mismatch', 'invariant'));
  });

  it('rejects a current value that is not stored as text', () => {
    const { scenario } = extended();
    currentRow(scenario, ofOverride, { value: 5 });
    expect(outcome(scenario)).toEqual(rejected('final-state-mismatch', 'invariant'));
  });

  it('rejects a history ID that is not a whole number', () => {
    const { scenario } = extended();
    historyRow(scenario, 3, { id: 3.5 });
    expect(outcome(scenario)).toEqual(
      rejected('history-extra', 'history-missing', 'history-order'),
    );
  });

  it('reads the outcome of a failed write only from a whole envelope', () => {
    const failed = (responseBody: string, status = 500) =>
      outcome(patch(22, { status, responseBody }, extended().scenario));
    const details = (outcome_: string) =>
      json({ error: { code: 'internal_error', message: 'x', details: { outcome: outcome_ } } });
    // Committed although the response denies it.
    expect(failed(details('not_committed'))).toEqual(
      invalid('final-state-mismatch', 'history-extra', 'server-error'),
    );
    for (const body of [
      details('unknown'),
      'oops',
      '{}',
      '{"error":null}',
      '{"error":{}}',
      '{"error":{"details":null}}',
    ]) {
      expect(failed(body)).toEqual(invalid('server-error', 'unchecked'));
    }
  });
});

describe('every write', () => {
  const answer = (seq: number, response: unknown, fields: object = {}) =>
    patch(seq, { responseBody: json(response), ...fields });
  const planSaved = (fields: object) => ({
    changed: true,
    entry: { capabilityKey: 'portfolios.max', value: 60, revision: 1 },
    policyRevision: 1,
    ...fields,
  });

  it.each<[string, Scenario]>([
    [
      'another value',
      answer(2, planSaved({ entry: { capabilityKey: 'portfolios.max', value: 61, revision: 1 } })),
    ],
    [
      'another entry revision',
      answer(2, planSaved({ entry: { capabilityKey: 'portfolios.max', value: 60, revision: 2 } })),
    ],
    ['no change', answer(2, planSaved({ changed: false }))],
    ['an extra field', answer(2, planSaved({ actor: 'alice' }))],
    ['a removal that keeps its entry', answer(11, { changed: true, entry: {}, policyRevision: 4 })],
  ])('rejects an acknowledgement with %s', (_name, scenario) => {
    expect(outcome(scenario)).toEqual(rejected('write-mismatch'));
  });

  it('rejects an acknowledgement under the wrong status', () => {
    for (const [seq, status] of [
      [2, 201],
      [6, 200],
      [11, 201],
    ] as const) {
      expect(outcome(patch(seq, { status }))).toEqual(rejected('status-mismatch'));
    }
  });

  it('rejects a revision that does not advance, and judges nothing after it', () => {
    const reused = answer(6, {
      changed: true,
      entry: { capabilityKey: 'portfolios.max', effect: 'grant', value: 70, revision: 1 },
      policyRevision: 1,
    });
    expect(outcome(reused)).toEqual(invalid('unchecked', 'write-mismatch'));
    const absent = answer(6, { changed: true, entry: null });
    expect(outcome(absent)).toEqual(invalid('unchecked', 'write-mismatch'));
  });

  it('rejects a repeated key in an acknowledgement', () => {
    const scenario = patch(19, {
      responseBody: (passing().requests.at(-2)?.responseBody ?? '').replace(
        '{',
        '{"changed":true,',
      ),
    });
    expect(outcome(scenario)).toEqual(invalid('unchecked', 'write-mismatch'));
  });

  it('rejects an acknowledged edit that should have been refused', () => {
    // The stale removal answered as if it had worked.
    const stale = answer(15, { changed: true, entry: null, policyRevision: 8 }, { status: 200 });
    expect(outcome(stale).codes).toContain('write-mismatch');
    const invalidBody = patch(16, {
      requestBody: json({ effect: 'revoke', value: 1, expectedRevision: 7 }),
    });
    expect(outcome(invalidBody)).toEqual(rejected('write-mismatch'));
  });

  it('rejects a valid edit that was refused', () => {
    const conflict = refusal('revision_conflict', { currentEntry: null });
    // A change that was refused, then a no-op that was refused.
    expect(outcome(answer(19, conflict, { status: 409 })).codes).toContain('write-mismatch');
    expect(outcome(answer(16, conflict, { status: 409 }))).toEqual(rejected('write-mismatch'));
  });

  it('checks the status and envelope of a refusal', () => {
    const current = { capabilityKey: 'portfolios.max', effect: 'revoke', revision: 7 };
    const conflict = (details: object) =>
      refusal('revision_conflict', { currentEntry: current, ...details });
    expect(outcome(patch(15, { status: 400 }))).toEqual(rejected('status-mismatch'));
    for (const body of [
      refusal('already_exists', { currentEntry: current }),
      conflict({ currentEntry: null }),
      conflict({ currentEntry: { ...current, revision: 4 } }),
      conflict({ outcome: 'unknown' }),
      conflict({ extra: 1 }),
      { error: { code: 'revision_conflict', message: 'x', details: { currentEntry: current } } },
    ]) {
      expect(outcome(answer(15, body))).toEqual(rejected('error-shape'));
    }
  });

  /** An extra, refused write after the last one, which changes nothing. */
  function refused(
    method: 'PUT' | 'POST',
    route: string,
    body: unknown,
    status: number,
    response: unknown,
    actor: string | null = null,
  ) {
    const scenario = passing();
    scenario.requests.push(write(21, method, route, [970, 980], actor, body, status, response));
    return scenario;
  }
  const issues = [{ path: '/value', message: 'bad' }];
  const badRequest = refusal('validation_failed', { issues });

  it.each<[string, 'PUT' | 'POST', string, unknown, string?]>([
    ['a value of the wrong type', 'PUT', PLAN_PATH, { value: 'x', expectedRevision: 9 }],
    ['an unknown field', 'PUT', PLAN_PATH, { value: 1, expectedRevision: 9, note: 1 }],
    ['an effect on a plan grant', 'PUT', PLAN_PATH, { effect: 'grant', value: 1 }],
    ['no effect on an override', 'PUT', OVERRIDE_PATH, { value: 1, expectedRevision: 7 }],
    ['a value on a removal', 'POST', `${PLAN_PATH}/remove`, { value: 1, expectedRevision: 9 }],
    ['a removal with no token', 'POST', `${PLAN_PATH}/remove`, {}],
    ['a removal with a null token', 'POST', `${PLAN_PATH}/remove`, { expectedRevision: null }],
    ['a null reason', 'PUT', PLAN_PATH, { value: 1, expectedRevision: 9, reason: null }],
    ['an unknown actor', 'PUT', PLAN_PATH, { value: 1, expectedRevision: 9 }, 'mallory'],
  ])('refuses %s with 400', (_name, method, route, body, actor) => {
    expect(outcome(refused(method, route, body, 400, badRequest, actor ?? null))).toEqual(passed);
    const accepted = refused(
      method,
      route,
      body,
      200,
      { changed: true, entry: null, policyRevision: 10 },
      actor ?? null,
    );
    expect(outcome(accepted)).toEqual(rejected('write-mismatch'));
  });

  it('refuses unknown entities with their own codes', () => {
    const body = { value: 1, expectedRevision: null };
    const route = '/v1/plans/none/grants/sso';
    expect(outcome(refused('PUT', route, body, 404, refusal('plan_not_found')))).toEqual(passed);
    expect(outcome(refused('PUT', route, body, 404, refusal('account_not_found')))).toEqual(
      rejected('error-shape'),
    );
  });

  it('refuses a request body that is not exact JSON', () => {
    for (const requestBody of ['{"value":1,"value":1,"expectedRevision":9}', '[]', 'null', 'x']) {
      const scenario = refused('PUT', PLAN_PATH, {}, 400, badRequest);
      expect(outcome(patch(21, { requestBody }, scenario))).toEqual(passed);
    }
  });

  it('keeps going after a confirmed rollback, but not after an unknown one', () => {
    const rollback = {
      error: { code: 'storage_unavailable', message: 'x', details: { outcome: 'not_committed' } },
    };
    const failed = refused('PUT', PLAN_PATH, { value: 81, expectedRevision: 9 }, 503, rollback);
    expect(outcome(failed)).toEqual(invalid('server-error'));
    const unsure = {
      error: { ...rollback.error, details: { outcome: 'unknown' } },
    };
    const lost = patch(21, { responseBody: json(unsure) }, failed);
    expect(outcome(lost)).toEqual(invalid('server-error', 'unchecked'));
  });
});

describe('commit times', () => {
  it('rejects an API time that is not the stored one, on either side', () => {
    const later = '2026-12-14T12:00:00.001Z';
    const api = spoil((s) => {
      apiItem(s, 3, { at: later });
    });
    const database = spoil((s) => {
      historyRow(s, 3, { at: later });
    });
    for (const scenario of [api, database]) {
      expect(outcome(scenario)).toEqual(rejected('history-mismatch'));
    }
  });
});
