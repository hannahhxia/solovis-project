/**
 * The narrow SQL behind one policy edit (D13). Every call belongs inside the
 * caller's write transaction. Current policy changes are guarded by key and
 * revision, and history is only ever inserted.
 */
import type { Capability, OverrideSnapshot, PlanSnapshot, SubjectKind } from '@solovis/shared';
import type { Database } from 'better-sqlite3';
import {
  CAPABILITY_COLUMNS,
  InvalidStoredDataError,
  mapBenefit,
  mapCapability,
  mapOverride,
  mapRevision,
  type CapabilityRow,
} from './rows.js';

export type Snapshot = PlanSnapshot | OverrideSnapshot;

export interface Current {
  readonly snapshot: Snapshot;
  readonly revision: number;
}

export interface Key {
  readonly subjectKind: SubjectKind;
  readonly subjectId: string;
  readonly capabilityKey: string;
}

export interface HistoryRecord extends Key {
  readonly at: string;
  readonly actor: string | null;
  readonly reason: string | null;
  readonly before: Snapshot | null;
  readonly after: Snapshot | null;
}

interface GrantRow {
  value: Buffer;
  revision: unknown;
}

interface OverrideRow {
  effect: unknown;
  value: Buffer | null;
  revision: unknown;
}

const columnsOf = (snapshot: Snapshot): [effect: string | null, value: string | null] => [
  'effect' in snapshot ? snapshot.effect : null,
  'value' in snapshot ? JSON.stringify(snapshot.value) : null,
];

export function createPolicyWrites(db: Database) {
  const planExists = db.prepare<[string]>('SELECT 1 FROM plans WHERE id = ?');
  const accountExists = db.prepare<[string]>('SELECT 1 FROM accounts WHERE id = ?');
  const capability = db.prepare<[string], CapabilityRow>(
    `SELECT ${CAPABILITY_COLUMNS} FROM capabilities c WHERE c.key = ?`,
  );
  const grant = db.prepare<[string, string], GrantRow>(
    `SELECT CAST(value AS BLOB) AS value, revision FROM plan_grants
     WHERE plan_id = ? AND capability_key = ?`,
  );
  const override = db.prepare<[string, string], OverrideRow>(
    `SELECT effect, CAST(value AS BLOB) AS value, revision FROM account_overrides
     WHERE account_id = ? AND capability_key = ?`,
  );
  const latest = db.prepare('SELECT COALESCE(MAX(id), 0) FROM policy_history').pluck();
  const history = db.prepare(
    `INSERT INTO policy_history
       (at, actor, subject_kind, subject_id, capability_key, operation, "before", "after", reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const plan = {
    insert: db.prepare(
      'INSERT INTO plan_grants (value, revision, plan_id, capability_key) VALUES (?, ?, ?, ?)',
    ),
    update: db.prepare(
      `UPDATE plan_grants SET value = ?, revision = ?
       WHERE plan_id = ? AND capability_key = ? AND revision = ?`,
    ),
    delete: db.prepare(
      'DELETE FROM plan_grants WHERE plan_id = ? AND capability_key = ? AND revision = ?',
    ),
  };
  const account = {
    insert: db.prepare(
      `INSERT INTO account_overrides (effect, value, revision, account_id, capability_key)
       VALUES (?, ?, ?, ?, ?)`,
    ),
    update: db.prepare(
      `UPDATE account_overrides SET effect = ?, value = ?, revision = ?
       WHERE account_id = ? AND capability_key = ? AND revision = ?`,
    ),
    delete: db.prepare(
      `DELETE FROM account_overrides
       WHERE account_id = ? AND capability_key = ? AND revision = ?`,
    ),
  };

  return {
    subjectExists(kind: SubjectKind, id: string): boolean {
      return (kind === 'plan' ? planExists : accountExists).get(id) !== undefined;
    },

    capability(key: string): Capability | null {
      const row = capability.get(key);
      return row === undefined ? null : mapCapability(row);
    },

    current(definition: Capability, key: Key): Current | null {
      if (key.subjectKind === 'plan') {
        const row = grant.get(key.subjectId, key.capabilityKey);
        if (row === undefined) return null;
        return {
          snapshot: { value: mapBenefit(definition, row.value, 'plan grant value') },
          revision: mapRevision(row.revision, 'entry revision'),
        };
      }
      const row = override.get(key.subjectId, key.capabilityKey);
      if (row === undefined) return null;
      return {
        snapshot: mapOverride(definition, row.effect, row.value),
        revision: mapRevision(row.revision, 'entry revision'),
      };
    },

    policyRevision(): number {
      return mapRevision(latest.get(), 'policy revision');
    },

    /** Returns the new history ID. */
    appendHistory(record: HistoryRecord): number {
      const { before, after } = record;
      const operation = before === null ? 'create' : after === null ? 'delete' : 'update';
      const result = history.run(
        record.at,
        record.actor,
        record.subjectKind,
        record.subjectId,
        record.capabilityKey,
        operation,
        before === null ? null : JSON.stringify(before),
        after === null ? null : JSON.stringify(after),
        record.reason,
      );
      return mapRevision(result.lastInsertRowid, 'history ID');
    },

    /** Applies one change; anything but exactly one row is an error. */
    apply(key: Key, before: Current | null, after: Snapshot | null, revision: number): void {
      const where = [key.subjectId, key.capabilityKey] as const;
      const table = key.subjectKind === 'plan' ? plan : account;
      let columns: (string | null)[] = [];
      if (after !== null) {
        const [effect, value] = columnsOf(after);
        columns = key.subjectKind === 'plan' ? [value] : [effect, value];
      }
      let changes: number;
      if (after === null) {
        if (before === null) throw new InvalidStoredDataError('nothing to remove');
        changes = table.delete.run(...where, before.revision).changes;
      } else if (before === null) {
        changes = table.insert.run(...columns, revision, ...where).changes;
      } else {
        changes = table.update.run(...columns, revision, ...where, before.revision).changes;
      }
      if (changes !== 1) throw new InvalidStoredDataError('the entry changed unexpectedly');
    },
  };
}
