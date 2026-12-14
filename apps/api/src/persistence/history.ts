/**
 * Reading the append-only history (D13, D14, O11): newest first by ID, below an
 * optional exclusive bound, so later edits never shift an older page.
 */
import { HistoryEntry, type SubjectKind } from '@solovis/shared';
import type { Database } from 'better-sqlite3';
import { Compile } from 'typebox/compile';
import { isValidBenefit } from '../domain/values.js';
import { readFrom } from './failures.js';
import {
  CAPABILITY_COLUMNS,
  InvalidStoredDataError,
  decodeText,
  mapCapability,
  parseCanonical,
  type CapabilityRow,
} from './rows.js';

interface Row extends CapabilityRow {
  id: unknown;
  at: Buffer;
  actor: Buffer | null;
  subject_kind: unknown;
  subject_id: unknown;
  capability_key: unknown;
  operation: unknown;
  before: Buffer | null;
  after: Buffer | null;
  reason: Buffer | null;
}

const columns = `h.id, CAST(h.at AS BLOB) AS at, CAST(h.actor AS BLOB) AS actor,
  h.subject_kind, h.subject_id, h.capability_key, h.operation,
  CAST(h."before" AS BLOB) AS "before", CAST(h."after" AS BLOB) AS "after",
  CAST(h.reason AS BLOB) AS reason, ${CAPABILITY_COLUMNS}`;

const from = 'FROM policy_history h LEFT JOIN capabilities c ON c.key = h.capability_key';

export const HISTORY_QUERY = `
  SELECT ${columns} ${from}
  WHERE h.id <= ? ORDER BY h.id DESC LIMIT ?`;

export const SUBJECT_HISTORY_QUERY = `
  SELECT ${columns} ${from}
  WHERE h.subject_kind = ? AND h.subject_id = ? AND h.id <= ? ORDER BY h.id DESC LIMIT ?`;

const entryCheck = Compile(HistoryEntry);

function mapEntry(row: Row, actors: readonly string[]): HistoryEntry {
  const capability = mapCapability(row);
  const text = (bytes: Buffer | null, what: string) =>
    bytes === null ? null : decodeText(bytes, what);
  const snapshot = (bytes: Buffer | null) =>
    bytes === null ? null : parseCanonical(bytes, 'history snapshot');
  const entry = {
    id: row.id,
    at: decodeText(row.at, 'history time'),
    actor: text(row.actor, 'history actor'),
    subjectKind: row.subject_kind,
    subjectId: row.subject_id,
    capabilityKey: row.capability_key,
    operation: row.operation,
    before: snapshot(row.before),
    after: snapshot(row.after),
    reason: text(row.reason, 'history reason'),
  };
  if (!entryCheck.Check(entry)) throw new InvalidStoredDataError('history entry');
  if (entry.actor !== null && !actors.includes(entry.actor)) {
    throw new InvalidStoredDataError('history actor');
  }
  for (const side of [entry.before, entry.after]) {
    if (side !== null && 'value' in side && !isValidBenefit(capability, side.value)) {
      throw new InvalidStoredDataError('history value does not fit its capability');
    }
  }
  return entry;
}

export interface Subject {
  readonly kind: SubjectKind;
  readonly id: string;
}

export function createHistoryRepository(db: Database, actors: readonly string[]) {
  const all = db.prepare<[number | bigint, number], Row>(HISTORY_QUERY);
  const bySubject = db.prepare<[string, string, number | bigint, number], Row>(
    SUBJECT_HISTORY_QUERY,
  );
  const planExists = db.prepare<[string]>('SELECT 1 FROM plans WHERE id = ?');
  const accountExists = db.prepare<[string]>('SELECT 1 FROM accounts WHERE id = ?');

  return {
    subjectExists({ kind, id }: Subject): boolean {
      return (
        readFrom(db, () => (kind === 'plan' ? planExists : accountExists).get(id)) !== undefined
      );
    },

    /** Entries with an ID up to `upper`, at most `count` of them. */
    entries(subject: Subject | null, upper: number | bigint, count: number): HistoryEntry[] {
      const rows = readFrom(db, () =>
        subject === null
          ? all.all(upper, count)
          : bySubject.all(subject.kind, subject.id, upper, count),
      );
      return rows.map((row) => mapEntry(row, actors));
    },
  };
}
