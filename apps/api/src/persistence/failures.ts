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

export function assertConnectionUsable(db: Database): void {
  if (retired.has(db) || db.open === false) {
    throw new TypeError('The database connection is not open');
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
  return error instanceof TypeError && error.message === 'The database connection is not open';
}

/** A name for logs. Never the message, which may quote stored values. */
export function failureCategory(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  return 'code' in error && typeof error.code === 'string' ? error.code : error.name;
}
