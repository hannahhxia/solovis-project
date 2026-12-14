/**
 * Numbered SQL migrations with a ledger. Initialization decides when to run
 * this (D15/O14); ordinary startup never does.
 */
import { readFileSync, readdirSync } from 'node:fs';
import type { Database } from 'better-sqlite3';

const MIGRATIONS = new URL('./migrations/', import.meta.url);
const FILE_PATTERN = /^(\d{3})-[a-z0-9-]+\.sql$/;

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export class UnsupportedSchemaError extends Error {
  override readonly name = 'UnsupportedSchemaError';
}

/** The migrations shipped with this build, numbered 1, 2, 3 without gaps. */
export function loadMigrations(): Migration[] {
  return readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file, index) => {
      const version = Number(FILE_PATTERN.exec(file)?.[1]);
      if (version !== index + 1) throw new Error(`Unexpected migration file name: ${file}`);
      return { version, name: file, sql: readFileSync(new URL(file, MIGRATIONS), 'utf8') };
    });
}

/**
 * Applies pending migrations in one write transaction. A ledger entry this build
 * does not know means the database is from another version: refuse it.
 */
export function applyMigrations(db: Database, migrations = loadMigrations()): void {
  const run = db.transaction(() => {
    db.exec(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version INTEGER NOT NULL PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL
       ) STRICT`,
    );
    const applied = db
      .prepare<[], { version: number; name: string }>(
        'SELECT version, name FROM schema_migrations ORDER BY version',
      )
      .all();
    applied.forEach((row, index) => {
      const known = migrations[index];
      if (known?.version !== row.version || known.name !== row.name) {
        throw new UnsupportedSchemaError(`Unknown applied migration ${String(row.version)}`);
      }
    });
    const record = db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
    );
    for (const migration of migrations.slice(applied.length)) {
      db.exec(migration.sql);
      record.run(migration.version, migration.name, new Date().toISOString());
    }
  });
  run.immediate();
}
