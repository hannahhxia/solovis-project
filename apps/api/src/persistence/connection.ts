/**
 * The one way to open the policy database (D16/O15, O18). Every connection gets
 * the same settings, reads them back, and refuses an unsafe engine. These
 * settings are protected: do not weaken them (AGENTS.md §4).
 */
import Database from 'better-sqlite3';

/** 3.51.3 fixed the WAL-reset corruption bug; 3.54.1 is what the pinned driver embeds. */
export const MIN_SAFE_SQLITE = '3.54.1';
export const BUSY_TIMEOUT_MS = 25;
export const WAL_AUTOCHECKPOINT_PAGES = 1000;

export class UnsafeEngineError extends Error {
  override readonly name = 'UnsafeEngineError';
}

export class ConnectionSettingError extends Error {
  override readonly name = 'ConnectionSettingError';
}

export interface ConnectionSettings {
  readonly journalMode: string;
  /** 2 is FULL. */
  readonly synchronous: number;
  readonly foreignKeys: number;
  readonly recursiveTriggers: number;
  readonly busyTimeoutMs: number;
  readonly walAutocheckpoint: number;
  readonly fullfsync: number;
  /** Recorded for reports, not set: it only matters when fullfsync is used. */
  readonly checkpointFullfsync: number;
}

export function assertSafeEngine(version: string): void {
  const actual = version.split('.').map(Number);
  const minimum = MIN_SAFE_SQLITE.split('.').map(Number);
  const firstDifference = minimum.findIndex((part, index) => actual[index] !== part);
  if (firstDifference === -1) return;
  if ((actual[firstDifference] ?? 0) > (minimum[firstDifference] ?? 0)) return;
  throw new UnsafeEngineError(`SQLite ${version} is older than ${MIN_SAFE_SQLITE}`);
}

function pragma(db: Database.Database, source: string): unknown {
  return db.pragma(source, { simple: true });
}

export function readSettings(db: Database.Database): ConnectionSettings {
  const number = (name: string): number => Number(pragma(db, name));
  return {
    journalMode: String(pragma(db, 'journal_mode')),
    synchronous: number('synchronous'),
    foreignKeys: number('foreign_keys'),
    recursiveTriggers: number('recursive_triggers'),
    busyTimeoutMs: number('busy_timeout'),
    walAutocheckpoint: number('wal_autocheckpoint'),
    fullfsync: number('fullfsync'),
    checkpointFullfsync: number('checkpoint_fullfsync'),
  };
}

const REQUIRED: Omit<ConnectionSettings, 'checkpointFullfsync'> = {
  journalMode: 'wal',
  synchronous: 2,
  foreignKeys: 1,
  recursiveTriggers: 1,
  busyTimeoutMs: BUSY_TIMEOUT_MS,
  walAutocheckpoint: WAL_AUTOCHECKPOINT_PAGES,
  fullfsync: 0,
};

/**
 * Opens a configured connection to a database file. Without `create`, a missing
 * file is an error, so ordinary startup cannot make an empty database.
 */
export function openDatabase(path: string, { create = false } = {}): Database.Database {
  const db = new Database(path, { fileMustExist: !create, timeout: BUSY_TIMEOUT_MS });
  try {
    assertSafeEngine(String(db.prepare('SELECT sqlite_version()').pluck().get()));
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    db.pragma('recursive_triggers = ON');
    db.pragma(`busy_timeout = ${String(BUSY_TIMEOUT_MS)}`);
    db.pragma(`wal_autocheckpoint = ${String(WAL_AUTOCHECKPOINT_PAGES)}`);
    db.pragma('fullfsync = OFF');
    const actual = readSettings(db);
    for (const [name, expected] of Object.entries(REQUIRED)) {
      const found = actual[name as keyof ConnectionSettings];
      if (found !== expected) {
        throw new ConnectionSettingError(`${name} is ${String(found)}, not ${String(expected)}`);
      }
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
