import type { Database } from 'better-sqlite3';

const retired = new WeakSet<Database>();

export function retireConnection(db: Database): void {
  retired.add(db);
  try {
    if (db.open) db.close();
  } catch {
    // The fence remains in place if closing the native handle fails.
  }
}

const NOT_OPEN = 'The database connection is not open';

/** Named, so that logs tell an operator a restart is needed. */
export class ConnectionUnusableError extends TypeError {
  override readonly name = 'ConnectionUnusableError';
  constructor() {
    super(NOT_OPEN);
  }
}

export function assertConnectionUsable(db: Database): void {
  if (retired.has(db) || db.open === false) throw new ConnectionUnusableError();
}

/** A damaged or foreign file: nothing further read through this handle counts. */
const UNTRUSTWORTHY = /^SQLITE_(CORRUPT|NOTADB)/;

export function retireIfUntrustworthy(db: Database, error: unknown): void {
  if (error instanceof Error && 'code' in error && UNTRUSTWORTHY.test(String(error.code))) {
    retireConnection(db);
  }
}

/** Every read goes through here, so that damage found by one stops them all (D16). */
export function readFrom<T>(db: Database, read: () => T): T {
  assertConnectionUsable(db);
  try {
    return read();
  } catch (error) {
    retireIfUntrustworthy(db, error);
    throw error;
  }
}

/**
 * Whether a failure means the store could not be reached (503) rather than that
 * something is wrong with the data or the code (500). D16.
 */
const UNAVAILABLE = /^SQLITE_(BUSY|LOCKED|IOERR|FULL|CANTOPEN|READONLY|NOTADB|PROTOCOL)/;

export function isStorageUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('code' in error && typeof error.code === 'string') return UNAVAILABLE.test(error.code);
  return error instanceof TypeError && error.message === NOT_OPEN;
}

/** A name for logs. Never the message, which may quote stored values. */
export function failureCategory(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  return 'code' in error && typeof error.code === 'string' ? error.code : error.name;
}
