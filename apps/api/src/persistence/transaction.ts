/**
 * One short synchronous write transaction, with its ending classified (D16/O16).
 * Nothing is retried.
 */
import type { Database } from 'better-sqlite3';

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
}

function settle(db: Database, error: unknown, committing: boolean): WriteResult<never> {
  if (db.inTransaction) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Judged by the transaction state below.
    }
    if (db.inTransaction) {
      // Reads on this connection would see uncommitted policy: stop using it.
      // Closing discards the transaction, and later requests fail closed.
      db.close();
      return { status: 'unknown', error };
    }
    return { status: 'rolled_back', error };
  }
  // No transaction is left. Once COMMIT was issued, that says nothing.
  return committing ? { status: 'unknown', error } : { status: 'rolled_back', error };
}

export function writeTransaction<T>(
  db: Database,
  body: () => { readonly write: boolean; readonly value: T },
  hooks: TransactionHooks = {},
): WriteResult<T> {
  try {
    db.exec('BEGIN IMMEDIATE');
  } catch (error) {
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
    hooks.afterCommit?.();
    return { status: 'finished', value };
  } catch (error) {
    return settle(db, error, committing);
  }
}
