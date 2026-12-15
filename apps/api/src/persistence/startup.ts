/**
 * The only way serving code should open the database (O14, O18): the checks run
 * on a read-only connection first, so a missing, foreign or outdated file is
 * refused without being created, migrated, seeded or switched to WAL.
 */
import BetterSqlite3, { type Database } from 'better-sqlite3';
import { BUSY_TIMEOUT_MS, openDatabase, readSettings } from './connection.js';
import { isUsablePath } from './location.js';
import { applyMigrations, loadMigrations } from './migrate.js';
import { GENERATOR_VERSIONS, SEED, type Profile } from './seed/generate.js';

export class DatabaseNotReadyError extends Error {
  override readonly name = 'DatabaseNotReadyError';
}

// Manifest digests for each profile’s generator version. Validate identity without regenerating or scanning policy.
const SEED_FINGERPRINTS: Readonly<Record<Profile, string>> = {
  demo: 'fffc641098515b7b6d19991bf094fb42c8e21594087f74ad4d7ecc37213cd304',
  acceptance: '93ba624894ab67bb725f5b6f2e7df9e7ad5fcbb3898598e760a3f8f859c20f53',
};

function isSupportedProfile(profile: string): profile is Profile {
  return Object.hasOwn(SEED_FINGERPRINTS, profile);
}

/** Every table, index and trigger, as SQLite stores them. */
function schemaOf(db: Database): string {
  const rows = db
    .prepare(
      `SELECT type, name, sql FROM sqlite_schema
       WHERE name NOT LIKE 'sqlite!_%' ESCAPE '!' ORDER BY type, name`,
    )
    .raw()
    .all();
  return JSON.stringify(rows);
}

function expectedSchema(): string {
  const db = new BetterSqlite3(':memory:');
  try {
    applyMigrations(db);
    return schemaOf(db);
  } finally {
    db.close();
  }
}

/** Throws unless the database has this build's schema and a supported seed. */
export function assertReady(db: Database): void {
  if (db.pragma('journal_mode', { simple: true }) !== 'wal') {
    throw new DatabaseNotReadyError('the database is not in WAL mode');
  }
  if (db.pragma('encoding', { simple: true }) !== 'UTF-8') {
    throw new DatabaseNotReadyError('the database encoding is not UTF-8');
  }
  if (schemaOf(db) !== expectedSchema()) {
    throw new DatabaseNotReadyError('the schema is missing or not the one this build expects');
  }
  const applied = db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all();
  const known = loadMigrations().map(({ version, name }) => ({ version, name }));
  if (JSON.stringify(applied) !== JSON.stringify(known)) {
    throw new DatabaseNotReadyError('the applied migrations are not the ones this build expects');
  }
  const seeds = db
    .prepare<
      [],
      { id: number; profile: string; generator_version: string; seed: number; fingerprint: string }
    >('SELECT id, profile, generator_version, seed, fingerprint FROM seed_metadata')
    .all();
  const [seed] = seeds;
  if (
    seeds.length !== 1 ||
    seed === undefined ||
    seed.id !== 1 ||
    !isSupportedProfile(seed.profile) ||
    seed.generator_version !== GENERATOR_VERSIONS[seed.profile] ||
    seed.seed !== SEED ||
    seed.fingerprint !== SEED_FINGERPRINTS[seed.profile]
  ) {
    throw new DatabaseNotReadyError('the seed is missing or unsupported');
  }
}

/** What was verified, for the startup log. Call on a database that passed. */
export function describeDatabase(db: Database) {
  const sqlite = String(db.prepare('SELECT sqlite_version()').pluck().get());
  const seed = db
    .prepare<[], { profile: string; generator_version: string }>(
      'SELECT profile, generator_version FROM seed_metadata WHERE id = 1',
    )
    .get();
  return {
    sqlite,
    profile: seed?.profile,
    generatorVersion: seed?.generator_version,
    settings: readSettings(db),
  };
}

export function openExistingDatabase(path: string): Database {
  if (!isUsablePath(path)) {
    throw new DatabaseNotReadyError('the database path is empty or has surrounding spaces');
  }
  try {
    const probe = new BetterSqlite3(path, {
      readonly: true,
      fileMustExist: true,
      timeout: BUSY_TIMEOUT_MS,
    });
    try {
      assertReady(probe);
    } finally {
      probe.close();
    }
  } catch (error) {
    if (error instanceof DatabaseNotReadyError) throw error;
    throw new DatabaseNotReadyError('the database is missing or unreadable', { cause: error });
  }
  return openDatabase(path);
}
