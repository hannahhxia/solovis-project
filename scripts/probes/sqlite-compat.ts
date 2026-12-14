/**
 * M0-T03 probe: native better-sqlite3 / embedded SQLite compatibility
 * (D12, D16/O15, O02, O18; TASKS M0-T03).
 *
 * Verifies on the current platform that the pinned driver loads its native
 * binding, that the embedded SQLite is at or above the minimum safe version,
 * and that every engine feature the design relies on works on a real
 * temporary database file: STRICT tables, JSON functions, WAL, FULL
 * synchronous mode, foreign keys, recursive triggers (append-only history
 * guard against REPLACE), BEGIN IMMEDIATE commit/rollback, concurrent WAL
 * snapshot reads, busy-timeout contention errors and TRUNCATE checkpoints.
 *
 * It is a capability probe, not the production schema (M1-T04) or the
 * startup safety check (M1-T04/M3-T04). That check belongs in
 * apps/api/src/persistence and must enforce the same minimum version recorded
 * in docs/evidence/m0-t03-native-sqlite.md; this file runs on import, so it is
 * not a module to import from.
 *
 * Run: node scripts/probes/sqlite-compat.ts   (exit 0 = all checks passed)
 */
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Minimum embedded SQLite accepted. 3.51.3 fixed the WAL-reset corruption bug
// (https://sqlite.org/wal.html#walresetbug); 3.54.0 fixed the most recent CVEs
// listed at https://sqlite.org/cves.html (checked 2026-12-13); 3.54.1 is the
// version embedded in the pinned better-sqlite3 13.2.0.
const MIN_SAFE_SQLITE = '3.54.1';
const BUSY_TIMEOUT_MS = 25;

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail === '' ? '' : `  ${detail}`}`);
  if (!ok) failures += 1;
}
function info(label: string, detail: string): void {
  console.log(`INFO  ${label}  ${detail}`);
}

function versionAtLeast(actual: string, minimum: string): boolean {
  const a = actual.split('.').map(Number);
  const m = minimum.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, m.length); i += 1) {
    const x = a[i] ?? 0;
    const y = m[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

/** Runs fn and returns the SQLite error code it throws, or 'NO_ERROR'. */
function errorCode(fn: () => unknown): string {
  try {
    fn();
    return 'NO_ERROR';
  } catch (error: unknown) {
    if (error instanceof Database.SqliteError) return error.code;
    return error instanceof Error ? `${error.name}: ${error.message}` : 'UNKNOWN';
  }
}

function openConfigured(path: string): Database.Database {
  const db = new Database(path);
  // Initial runtime settings per connection (D16/O15).
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('recursive_triggers = ON');
  db.pragma(`busy_timeout = ${String(BUSY_TIMEOUT_MS)}`);
  db.pragma('wal_autocheckpoint = 1000');
  return db;
}

const dir = mkdtempSync(join(tmpdir(), 'solovis-sqlite-probe-'));
const dbPath = join(dir, 'probe.db');
console.log(`platform ${process.platform}/${process.arch}  node ${process.version}`);

try {
  const a = openConfigured(dbPath);
  const b = openConfigured(dbPath);

  // --- Engine version and build -----------------------------------------
  const version = (a.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v;
  check(
    `embedded SQLite >= ${MIN_SAFE_SQLITE} (WAL-reset fix >= 3.51.3)`,
    versionAtLeast(version, MIN_SAFE_SQLITE),
    version,
  );
  const sourceId = (a.prepare('SELECT sqlite_source_id() AS s').get() as { s: string }).s;
  info('sqlite_source_id', sourceId);
  const compileOptions = (
    a.prepare('PRAGMA compile_options').all() as { compile_options: string }[]
  ).map((row) => row.compile_options);
  info('compile_options', compileOptions.join(' '));
  check('threadsafe build', !compileOptions.includes('THREADSAFE=0'));

  // --- Connection settings (D16/O15) --------------------------------------
  check('journal_mode = wal', a.pragma('journal_mode', { simple: true }) === 'wal');
  check('synchronous = FULL (2)', a.pragma('synchronous', { simple: true }) === 2);
  check('foreign_keys = ON', a.pragma('foreign_keys', { simple: true }) === 1);
  check('recursive_triggers = ON', a.pragma('recursive_triggers', { simple: true }) === 1);
  // This build defaults foreign_keys and recursive_triggers to ON and WAL
  // synchronous to NORMAL, so a readback after setting alone cannot show the
  // PRAGMA works. Toggle each on a fresh connection and read it back.
  {
    const fresh = new Database(dbPath);
    const read = (name: string) => fresh.pragma(name, { simple: true });
    info(
      'build defaults on a fresh connection',
      `foreign_keys=${String(read('foreign_keys'))} recursive_triggers=${String(read('recursive_triggers'))} synchronous=${String(read('synchronous'))}`,
    );
    for (const name of ['foreign_keys', 'recursive_triggers']) {
      fresh.pragma(`${name} = OFF`);
      const off = read(name);
      fresh.pragma(`${name} = ON`);
      check(`${name} PRAGMA takes effect (OFF then ON)`, off === 0 && read(name) === 1);
    }
    fresh.pragma('synchronous = NORMAL');
    const normal = read('synchronous');
    fresh.pragma('synchronous = FULL');
    check(
      'synchronous PRAGMA takes effect (NORMAL then FULL)',
      normal === 1 && read('synchronous') === 2,
    );
    fresh.close();
  }
  check(
    `busy_timeout = ${String(BUSY_TIMEOUT_MS)}`,
    a.pragma('busy_timeout', { simple: true }) === BUSY_TIMEOUT_MS,
  );
  check('wal_autocheckpoint = 1000', a.pragma('wal_autocheckpoint', { simple: true }) === 1000);
  const fullfsync = a.pragma('fullfsync', { simple: true });
  const checkpointFullfsync = a.pragma('checkpoint_fullfsync', { simple: true });
  check(
    'fullfsync OFF (O15 initial setting, recorded)',
    fullfsync === 0,
    `fullfsync=${String(fullfsync)} checkpoint_fullfsync=${String(checkpointFullfsync)}`,
  );

  // --- STRICT tables --------------------------------------------------------
  a.exec(`
    CREATE TABLE parent (id TEXT PRIMARY KEY NOT NULL) STRICT;
    CREATE TABLE typed (
      k TEXT PRIMARY KEY NOT NULL,
      n INTEGER NOT NULL CHECK (n BETWEEN 0 AND 9007199254740991),
      v TEXT NOT NULL CHECK (json_valid(v) AND json_type(v) IN ('true', 'integer', 'text')),
      parent_id TEXT NOT NULL REFERENCES parent(id)
    ) STRICT;
    INSERT INTO parent (id) VALUES ('p1');
  `);
  const insertTyped = a.prepare('INSERT INTO typed (k, n, v, parent_id) VALUES (?, ?, ?, ?)');
  check(
    'STRICT rejects TEXT in INTEGER column',
    errorCode(() => insertTyped.run('s1', 'abc', 'true', 'p1')) === 'SQLITE_CONSTRAINT_DATATYPE',
  );
  check(
    'STRICT rejects fractional REAL in INTEGER column',
    errorCode(() => insertTyped.run('s2', 1.5, 'true', 'p1')) === 'SQLITE_CONSTRAINT_DATATYPE',
  );
  check(
    'CHECK rejects negative integer',
    errorCode(() => insertTyped.run('s3', -1, 'true', 'p1')) === 'SQLITE_CONSTRAINT_CHECK',
  );

  // --- JSON functions and exact safe-integer round trips -----------------
  check(
    'JSON CHECK rejects invalid JSON text',
    errorCode(() => insertTyped.run('j1', 1, 'not json', 'p1')) === 'SQLITE_CONSTRAINT_CHECK',
  );
  check(
    'JSON CHECK rejects JSON false',
    errorCode(() => insertTyped.run('j2', 1, 'false', 'p1')) === 'SQLITE_CONSTRAINT_CHECK',
  );
  check(
    'JSON CHECK rejects JSON real',
    errorCode(() => insertTyped.run('j3', 1, '1.5', 'p1')) === 'SQLITE_CONSTRAINT_CHECK',
  );
  insertTyped.run('max', 9007199254740991, '9007199254740991', 'p1');
  insertTyped.run('zero', 0, '0', 'p1');
  insertTyped.run('enum', 1, '"gold"', 'p1');
  const roundTrip = a
    .prepare("SELECT k, n, v, json_type(v) AS t, json_extract(v, '$') AS x FROM typed ORDER BY k")
    .all() as { k: string; n: number; v: string; t: string; x: unknown }[];
  const byKey = new Map(roundTrip.map((row) => [row.k, row]));
  check(
    'INTEGER round trip 9007199254740991 exact',
    byKey.get('max')?.n === 9007199254740991 &&
      byKey.get('max')?.x === 9007199254740991 &&
      byKey.get('max')?.t === 'integer',
    JSON.stringify(byKey.get('max')),
  );
  check(
    'INTEGER round trip 0 exact',
    byKey.get('zero')?.n === 0 && byKey.get('zero')?.x === 0,
    JSON.stringify(byKey.get('zero')),
  );
  check(
    'JSON text value round trip',
    byKey.get('enum')?.x === 'gold' && byKey.get('enum')?.t === 'text',
    JSON.stringify(byKey.get('enum')),
  );

  // --- Foreign keys -----------------------------------------------------------
  check(
    'foreign key enforced on insert',
    errorCode(() => insertTyped.run('fk', 1, 'true', 'missing')) === 'SQLITE_CONSTRAINT_FOREIGNKEY',
  );

  // --- Append-only history triggers and recursive_triggers -------------------
  a.exec(`
    CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, note TEXT NOT NULL) STRICT;
    CREATE TRIGGER history_no_update BEFORE UPDATE ON history BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
    CREATE TRIGGER history_no_delete BEFORE DELETE ON history BEGIN SELECT RAISE(ABORT, 'history is append-only'); END;
    INSERT INTO history (note) VALUES ('first');
  `);
  check(
    'trigger blocks UPDATE of history',
    errorCode(() => a.prepare("UPDATE history SET note = 'x' WHERE id = 1").run()) ===
      'SQLITE_CONSTRAINT_TRIGGER',
  );
  check(
    'trigger blocks DELETE of history',
    errorCode(() => a.prepare('DELETE FROM history WHERE id = 1').run()) ===
      'SQLITE_CONSTRAINT_TRIGGER',
  );
  check(
    'recursive_triggers ON: REPLACE fires delete trigger and is blocked',
    errorCode(() =>
      a.prepare("INSERT OR REPLACE INTO history (id, note) VALUES (1, 'replaced')").run(),
    ) === 'SQLITE_CONSTRAINT_TRIGGER',
  );
  a.pragma('recursive_triggers = OFF');
  const replacedWithoutRecursive = errorCode(() =>
    a.prepare("INSERT OR REPLACE INTO history (id, note) VALUES (1, 'replaced')").run(),
  );
  info(
    'control: recursive_triggers OFF lets REPLACE bypass the delete trigger',
    replacedWithoutRecursive,
  );
  a.pragma('recursive_triggers = ON');

  // --- Transactions: BEGIN IMMEDIATE commit and rollback ----------------------
  const countHistory = (db: Database.Database): number =>
    (db.prepare('SELECT COUNT(*) AS c FROM history').get() as { c: number }).c;
  const before = countHistory(a);
  const failing = a.transaction(() => {
    a.prepare("INSERT INTO history (note) VALUES ('rolled back')").run();
    throw new Error('injected failure after insert');
  });
  const rolledBack = errorCode(() => failing.immediate());
  check(
    'BEGIN IMMEDIATE transaction rolls back on failure',
    rolledBack.includes('injected failure') && countHistory(a) === before && !a.inTransaction,
  );
  a.transaction(() =>
    a.prepare("INSERT INTO history (note) VALUES ('committed')").run(),
  ).immediate();
  check('BEGIN IMMEDIATE transaction commits', countHistory(a) === before + 1);

  // --- WAL: concurrent snapshot read and write lock contention --------------
  const committedCount = countHistory(b);
  a.exec('BEGIN IMMEDIATE');
  a.prepare("INSERT INTO history (note) VALUES ('uncommitted')").run();
  check(
    'WAL reader sees last committed state during an open write',
    countHistory(b) === committedCount,
  );
  const started = process.hrtime.bigint();
  const busy = errorCode(() => b.exec('BEGIN IMMEDIATE'));
  const waitedMs = Number(process.hrtime.bigint() - started) / 1e6;
  check('second writer gets SQLITE_BUSY', busy === 'SQLITE_BUSY');
  // The busy handler must actually wait out the timeout, and not hang.
  check(
    `second writer waited at least busy_timeout (${String(BUSY_TIMEOUT_MS)} ms) and under 1 s`,
    waitedMs >= BUSY_TIMEOUT_MS && waitedMs < 1000,
    `waited ${waitedMs.toFixed(1)} ms`,
  );
  a.exec('COMMIT');
  check('WAL reader sees the write after commit', countHistory(b) === committedCount + 1);

  // --- Checkpoint ----------------------------------------------------------
  const walPath = `${dbPath}-wal`;
  const walBefore = existsSync(walPath) ? statSync(walPath).size : -1;
  const checkpoint = a.pragma('wal_checkpoint(TRUNCATE)') as {
    busy: number;
    log: number;
    checkpointed: number;
  }[];
  const walAfter = existsSync(walPath) ? statSync(walPath).size : -1;
  check(
    'wal_checkpoint(TRUNCATE) succeeds and empties the WAL',
    checkpoint[0]?.busy === 0 && walBefore > 0 && walAfter === 0,
    `result=${JSON.stringify(checkpoint[0])} wal bytes before=${String(walBefore)} after=${String(walAfter)}`,
  );

  // --- Observed defaults (informational) ----------------------------------
  const defensive = errorCode(() => {
    a.pragma('writable_schema = ON');
    a.prepare("UPDATE sqlite_schema SET sql = sql WHERE name = 'history'").run();
  });
  info(
    'defensive mode (writable_schema UPDATE of sqlite_schema)',
    defensive === 'NO_ERROR' ? 'allowed' : `blocked: ${defensive}`,
  );
  a.pragma('writable_schema = OFF');

  b.close();
  a.close();
  check('connections closed cleanly', !a.open && !b.open);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(
  failures === 0
    ? 'RESULT: SQLite compatibility probe passed'
    : `RESULT: ${String(failures)} failure(s)`,
);
process.exitCode = failures === 0 ? 0 : 1;
