/**
 * One short synchronous write transaction, with its ending classified (D16/O16).
 * Nothing is retried.
 */
import type { Database } from 'better-sqlite3';
import { assertConnectionUsable, retireConnection, retireIfUntrustworthy } from './failures.js';

export type WriteResult<T> =
  /** Committed, or rolled back on purpose because nothing was to be written. */
  | { readonly status: 'finished'; readonly value: T }
  /** A failure, and nothing changed. */
  | { readonly status: 'rolled_back'; readonly error: unknown }
  /** A failure, and whether the change was committed cannot be established. */
  | { readonly status: 'unknown'; readonly error: unknown };

/** Test seams. */
export interface TransactionHooks {
  readonly beforeCommit?: () => void;
  readonly afterCommit?: () => void;
  /** A fault here stands for a rollback that cannot be done. */
  readonly beforeRollback?: () => void;
}

function settle(
  db: Database,
  error: unknown,
  commitAttempted: boolean,
  hooks: TransactionHooks,
): WriteResult<never> {
  try {
    if (db.open && db.inTransaction) {
      hooks.beforeRollback?.();
      db.exec('ROLLBACK');
      if (!db.inTransaction) return { status: 'rolled_back', error };
    } else if (db.open && !commitAttempted) {
      return { status: 'rolled_back', error };
    }
  } catch {
    // A failed rollback or state check cannot establish the outcome.
  }
  retireConnection(db);
  return { status: 'unknown', error };
}

export function writeTransaction<T>(
  db: Database,
  body: () => { readonly write: boolean; readonly value: T },
  hooks: TransactionHooks = {},
): WriteResult<T> {
  try {
    assertConnectionUsable(db);
    db.exec('BEGIN IMMEDIATE');
  } catch (error) {
    retireIfUntrustworthy(db, error);
    return { status: 'rolled_back', error };
  }
  let committing = false;
  try {
    const { write, value } = body();
    if (!write) {
      db.exec('ROLLBACK');
      return { status: 'finished', value };
    }
    hooks.beforeCommit?.();
    committing = true;
    db.exec('COMMIT');
    try {
      hooks.afterCommit?.();
    } catch (error) {
      // The acknowledgement was lost after a successful COMMIT.
      return { status: 'unknown', error };
    }
    return { status: 'finished', value };
  } catch (error) {
    const result = settle(db, error, committing, hooks);
    retireIfUntrustworthy(db, error);
    return result;
  }
}
