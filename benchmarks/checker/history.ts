/**
 * History and state checks (M5-T03; D5, D13 I3/I4, D14, D18 O26).
 *
 * The expected history and state come from the intended edits replayed in the
 * reference model, never from the server's history. The database rows and the
 * API pages are each compared with that replay, so they are also compared with
 * each other. The database is checked against I3 and I4 on its own as well,
 * which still applies when the effect of a write is unknown.
 */
import { isDeepStrictEqual } from 'node:util';
import type { SubjectKind } from '@solovis/shared';
import type { ExpectedHistory, ReferenceModel } from '../../tests/reference/model.ts';
import type { SeedManifest } from '../../tests/reference/manifest.ts';
import type { Flag } from './check.ts';
import { hasKeys, isRecord, parseExact } from './json.ts';
import type { TraceCurrentRow, TraceFinal, TraceHistoryRow, TraceInitial } from './trace.ts';

/** D14 page limit, which capture asks for. */
const PAGE_LIMIT = 100;

/** A history record from either source, with `before` and `after` as values. */
type Entry = Record<string, unknown>;

const keyOf = (kind: string, subject: string, capability: string) =>
  `${kind} ${subject} ${capability}`;

function storedJson(text: unknown): unknown {
  if (text === null) return null;
  const parsed = typeof text === 'string' ? parseExact(text) : { ok: false as const };
  // A stored "null" is not SQL NULL, and unparsable text matches nothing.
  return parsed.ok && parsed.value !== null ? parsed.value : undefined;
}

/** Every seeded or edited key must hold what the model holds, and no other key exists. */
function checkCurrent(
  model: ReferenceModel,
  manifest: SeedManifest,
  changes: readonly ExpectedHistory[],
  rows: readonly TraceCurrentRow[],
  changedCode: 'seed-mismatch' | 'final-state-mismatch',
  report: Flag,
): void {
  const current = new Map<string, TraceCurrentRow>();
  for (const row of rows) {
    const key = keyOf(row.subjectKind, row.subjectId, row.capabilityKey);
    if (current.has(key)) report(changedCode, `duplicate current row ${key}`);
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
      const code = edited.has(key) ? changedCode : 'seed-mismatch';
      report(code, `current policy for ${key} differs from the model`);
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

/** Before the first request: the seeded policy at revision 0 and no history. */
export function checkInitialState(
  model: ReferenceModel,
  manifest: SeedManifest,
  initial: TraceInitial,
  report: Flag,
): void {
  if (initial.historyCount !== 0) {
    report('seed-mismatch', `history was not empty before the first request`);
  }
  checkCurrent(model, manifest, [], initial.current, 'seed-mismatch', report);
}

/** I3: committed IDs strictly increase, so none is reused. */
function checkIds(rows: readonly TraceHistoryRow[], report: Flag): void {
  let previous = 0;
  for (const row of rows) {
    if (!Number.isSafeInteger(row.id) || row.id <= previous) {
      report('history-order', `history ID ${String(row.id)} is not strictly increasing`);
    }
    previous = row.id;
  }
}

/** I4, over every key that is current or has history. */
function checkInvariant(
  history: readonly TraceHistoryRow[],
  current: readonly TraceCurrentRow[],
  report: Flag,
): void {
  const latest = new Map<string, TraceHistoryRow>();
  for (const row of history) {
    latest.set(keyOf(row.subjectKind, row.subjectId, row.capabilityKey), row);
  }
  for (const row of current) {
    const key = keyOf(row.subjectKind, row.subjectId, row.capabilityKey);
    const last = latest.get(key);
    latest.delete(key);
    const value = storedJson(row.value);
    const snapshot =
      row.effect === null
        ? { value }
        : row.effect === 'revoke'
          ? { effect: row.effect }
          : { effect: row.effect, value };
    const holds =
      row.revision === 0
        ? last === undefined
        : last?.id === row.revision && isDeepStrictEqual(storedJson(last.after), snapshot);
    if (!holds) report('invariant', `I4: history does not lead to the current entry ${key}`);
  }
  for (const [key, last] of latest) {
    if (last.operation !== 'delete' || last.after !== null) {
      report('invariant', `I4: ${key} is absent but its latest history is not a delete`);
    }
  }
}

/** The D13 `UtcTimestamp` form. The value itself cannot be predicted. */
function isTimestamp(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString() === value;
}

/**
 * The entries of the captured pages, their timestamps set apart, after checking
 * the D14 contract: newest first, and `nextBefore` only while more exist.
 */
function apiEntries(
  pages: readonly unknown[],
  report: Flag,
  times: Map<unknown, unknown>,
): Entry[] {
  if (pages.length === 0) report('missing-records', 'no API history pages were captured');
  const entries: Entry[] = [];
  let previous = Number.POSITIVE_INFINITY;
  for (const [index, page] of pages.entries()) {
    const fail = (message: string) => {
      report('history-page', `API history page ${String(index + 1)}: ${message}`);
    };
    const parsed = typeof page === 'string' ? parseExact(page) : { ok: false as const };
    const body = parsed.ok ? parsed.value : undefined;
    if (!hasKeys(body, 'items', 'nextBefore')) {
      fail('not an exact history page');
      continue;
    }
    const { items, nextBefore } = body;
    if (!Array.isArray(items) || items.length > PAGE_LIMIT) {
      fail('items is not a list within the page limit');
      continue;
    }
    let lastId: unknown;
    for (const item of items as unknown[]) {
      if (!isRecord(item)) {
        fail('an item is not an object');
        continue;
      }
      const { at, ...entry } = item;
      if (!isTimestamp(at)) fail('an item has no UTC timestamp');
      lastId = entry['id'];
      if (isTimestamp(at)) times.set(lastId, at);
      if (typeof lastId === 'number' && lastId < previous) previous = lastId;
      else fail('IDs are not strictly descending');
      entries.push(entry);
    }
    const last = index === pages.length - 1;
    if (index > 0 && items.length === 0) fail('empty, though more entries were announced');
    if (nextBefore !== null && nextBefore !== lastId) fail('nextBefore is not the last ID');
    if (!last && nextBefore === null) fail('pages follow the last one');
    if (last && nextBefore !== null) {
      report('missing-records', 'the API history pages after the last one were not captured');
    }
  }
  return entries;
}

/** Exactly one record for each expected one, equal in every field. */
function compareHistory(
  source: string,
  got: readonly Entry[],
  want: readonly Entry[],
  report: Flag,
): void {
  const byId = new Map<unknown, Entry>(got.map((entry) => [entry['id'], entry]));
  if (byId.size !== got.length) report('history-order', `${source} repeats a history ID`);
  for (const item of want) {
    const id = String(item['id']);
    const entry = byId.get(item['id']);
    if (entry === undefined) {
      report('history-missing', `${source} has no history ${id}`);
      continue;
    }
    byId.delete(item['id']);
    if (!isDeepStrictEqual(entry, item)) {
      report('history-mismatch', `${source} history ${id} differs from what was expected`);
    }
  }
  for (const id of byId.keys()) {
    report('history-extra', `${source} has history ${String(id)} that was not expected`);
  }
}

/**
 * After the last request. `changes` is `null` when the effect of a write is
 * unknown; then only the database's own consistency and the API's agreement
 * with it can be judged.
 */
export function checkFinalState(
  model: ReferenceModel,
  manifest: SeedManifest,
  changes: readonly ExpectedHistory[] | null,
  final: TraceFinal,
  report: Flag,
): void {
  checkIds(final.history, report);
  checkInvariant(final.history, final.current, report);
  const times = new Map<unknown, unknown>();
  const api = apiEntries(final.apiHistory, report, times);
  // A time cannot be predicted, so it is held only to the stored one.
  for (const { id, at } of final.history) {
    if (times.has(id) && times.get(id) !== at) {
      report('history-mismatch', `the API time of history ${String(id)} is not the stored one`);
    }
  }
  const database = final.history.map(({ at: _, ...row }): Entry => ({
    ...row,
    before: storedJson(row.before),
    after: storedJson(row.after),
  }));
  if (changes === null) {
    compareHistory('the API', api, database, report);
    return;
  }
  const expected = changes.map((change): Entry => ({ ...change }));
  compareHistory('the database', database, expected, report);
  compareHistory('the API', api, expected, report);
  checkCurrent(model, manifest, changes, final.current, 'final-state-mismatch', report);
}
