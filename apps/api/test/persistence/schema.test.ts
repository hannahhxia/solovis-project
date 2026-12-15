// Real temporary database files: the constraints under test are SQLite's.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import BetterSqlite3, { type Database } from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConnectionSettingError,
  MIN_SAFE_SQLITE,
  UnsafeEngineError,
  assertSafeEngine,
  openDatabase,
  readSettings,
} from '../../src/persistence/connection.js';
import {
  UnsupportedSchemaError,
  applyMigrations,
  loadMigrations,
} from '../../src/persistence/migrate.js';

const MAX = 9007199254740991;
let directory: string;
let file: string;
let db: Database;

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'entitlements-schema-'));
  file = path.join(directory, 'policy.sqlite3');
  db = openDatabase(file, { create: true });
  applyMigrations(db);
  db.exec(`
    INSERT INTO plans VALUES ('pro', 'Pro', NULL), ('basic', 'Basic', NULL);
    INSERT INTO capabilities VALUES ('portfolios.max', 'integer', NULL, NULL);
    INSERT INTO capabilities VALUES ('support.tier', 'enum', '["gold","silver"]', NULL);
    INSERT INTO accounts VALUES ('acct_000001', 'One', 'pro');
  `);
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

const grant = (value: string | null, revision = 0) =>
  db.prepare("INSERT INTO plan_grants VALUES ('pro', 'portfolios.max', ?, ?)").run(value, revision);

const override = (effect: string, value: string | null, revision = 0) =>
  db
    .prepare("INSERT INTO account_overrides VALUES ('acct_000001', 'portfolios.max', ?, ?, ?)")
    .run(effect, value, revision);

const history = (operation: string, before: string | null, after: string | null) =>
  db
    .prepare(
      `INSERT INTO policy_history
         (at, subject_kind, subject_id, capability_key, operation, "before", "after")
       VALUES ('2026-12-13T00:00:00.000Z', 'plan', 'pro', 'portfolios.max', ?, ?, ?)`,
    )
    .run(operation, before, after);

const historyCount = () => db.prepare('SELECT count(*) FROM policy_history').pluck().get();

describe('connection', () => {
  it('applies and reads back the protected settings on every connection', () => {
    const second = openDatabase(file);
    for (const connection of [db, second]) {
      expect(readSettings(connection)).toStrictEqual({
        journalMode: 'wal',
        synchronous: 2,
        foreignKeys: 1,
        recursiveTriggers: 1,
        busyTimeoutMs: 25,
        walAutocheckpoint: 1000,
        fullfsync: 0,
        checkpointFullfsync: 0,
      });
    }
    expect(() => second.exec("INSERT INTO accounts VALUES ('x', 'X', 'missing')")).toThrow(
      /FOREIGN KEY/,
    );
    second.close();
  });

  it('does not create a missing database unless asked', () => {
    const missing = path.join(directory, 'absent.sqlite3');
    expect(() => openDatabase(missing)).toThrow();
    expect(existsSync(missing)).toBe(false);
  });

  it.each(['3.54.0', '3.51.3', '2.99.99', '3.54'])('refuses SQLite %s', (version) => {
    expect(() => assertSafeEngine(version)).toThrow(UnsafeEngineError);
  });

  it.each([MIN_SAFE_SQLITE, '3.54.2', '3.55.0', '4.0.0'])('accepts SQLite %s', (version) => {
    expect(() => assertSafeEngine(version)).not.toThrow();
  });
});

describe('opening fails closed', () => {
  it('refuses to open on an engine older than the minimum', () => {
    const prepare = Reflect.get(BetterSqlite3.prototype, 'prepare') as (
      this: Database,
      source: string,
    ) => ReturnType<Database['prepare']>;
    vi.spyOn(BetterSqlite3.prototype, 'prepare').mockImplementation(function (
      this: Database,
      source: string,
    ) {
      return prepare.call(this, source === 'SELECT sqlite_version()' ? "SELECT '3.51.2'" : source);
    });
    expect(() => openDatabase(file)).toThrow(UnsafeEngineError);
  });

  it.each([
    ['synchronous = FULL', 'synchronous = NORMAL'],
    ['foreign_keys = ON', 'foreign_keys = OFF'],
    ['recursive_triggers = ON', 'recursive_triggers = OFF'],
  ])('refuses a connection where "%s" did not take effect', (wanted, actual) => {
    const pragma: (
      this: Database,
      source: string,
      options?: BetterSqlite3.PragmaOptions,
    ) => unknown = Reflect.get(BetterSqlite3.prototype, 'pragma');
    vi.spyOn(BetterSqlite3.prototype, 'pragma').mockImplementation(function (
      this: Database,
      source: string,
      options?: BetterSqlite3.PragmaOptions,
    ) {
      return pragma.call(this, source === wanted ? actual : source, options);
    });
    expect(() => openDatabase(file)).toThrow(ConnectionSettingError);
  });
});

describe('migrations', () => {
  it('takes the write lock before reading the ledger', () => {
    const other = openDatabase(file);
    other.exec('BEGIN IMMEDIATE');
    try {
      expect(() => applyMigrations(db)).toThrow(/locked/);
    } finally {
      other.exec('ROLLBACK');
      other.close();
    }
  });

  it.each([
    ['accounts_by_name', ['name', 'id']],
    ['policy_history_by_subject', ['subject_kind', 'subject_id', 'id']],
  ])('creates the %s index', (name, columns) => {
    const found = db
      .prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno')
      .pluck()
      .all(name);
    expect(found).toStrictEqual(columns);
  });

  it('creates the six domain tables, seed metadata and ledger, all STRICT, once', () => {
    applyMigrations(db);
    const tables = db
      .prepare<[], { name: string; strict: number }>(
        "SELECT name, strict FROM pragma_table_list WHERE schema = 'main' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all();
    expect(tables).toStrictEqual(
      [
        'account_overrides',
        'accounts',
        'capabilities',
        'plan_grants',
        'plans',
        'policy_history',
        'schema_migrations',
        'seed_metadata',
      ].map((name) => ({ name, strict: 1 })),
    );
    expect(db.prepare('SELECT count(*) FROM schema_migrations').pluck().get()).toBe(3);
  });

  it('refuses a database carrying a migration this build does not know', () => {
    db.exec("INSERT INTO schema_migrations VALUES (4, '004-later.sql', 'now')");
    expect(() => applyMigrations(db)).toThrow(UnsupportedSchemaError);
  });

  it('leaves nothing behind when a migration fails', () => {
    const broken = [
      ...loadMigrations(),
      { version: 4, name: '004-x.sql', sql: 'CREATE TABLE t(a); nonsense' },
    ];
    expect(() => applyMigrations(db, broken)).toThrow();
    expect(db.prepare("SELECT count(*) FROM sqlite_master WHERE name = 't'").pluck().get()).toBe(0);
  });
});

const BAD_VALUES: (string | null)[] = [
  '5\u0000garbage',
  '"gold"\u0000',
  'true\u0000',
  'false',
  'null',
  '-1',
  '-0',
  '1.5',
  '1.0',
  '1e3',
  String(MAX + 1),
  '99999999999999999999',
  '[1]',
  '{"a":1}',
  'gold',
  "'gold'",
  ' 5',
  '5\n',
  '',
];
const GOOD_VALUES = [
  JSON.stringify('escaped \u0000 text'),
  'true',
  '0',
  '5',
  String(MAX),
  '"gold"',
  JSON.stringify('é "quoted" 😀\n'),
];

describe('stored values', () => {
  it.each(BAD_VALUES)('rejects %j in a plan grant and an override grant', (value) => {
    expect(() => grant(value)).toThrow(/CHECK/);
    expect(() => override('grant', value)).toThrow(/CHECK/);
  });

  it.each(GOOD_VALUES)('accepts %j and returns it unchanged', (value) => {
    grant(value);
    override('grant', value);
    expect(db.prepare('SELECT value FROM plan_grants').pluck().get()).toBe(value);
  });

  it('keeps the largest safe integer exact', () => {
    grant(JSON.stringify(MAX), MAX);
    expect(db.prepare('SELECT revision FROM plan_grants').pluck().get()).toBe(MAX);
  });

  it('allows a revoke only without a value, and a grant only with one', () => {
    expect(() => override('revoke', 'true')).toThrow(/CHECK/);
    expect(() => override('grant', null)).toThrow(/CHECK/);
    expect(() => override('suspend', 'true')).toThrow(/CHECK/);
    expect(() => grant(null)).toThrow(/NOT NULL/);
    override('revoke', null);
  });

  it.each([-1, MAX + 1])('rejects revision %s', (revision) => {
    expect(() => grant('1', revision)).toThrow(/CHECK/);
    expect(() => override('grant', '1', revision)).toThrow(/CHECK/);
  });

  it('holds one entry per key (I1)', () => {
    grant('1');
    override('revoke', null);
    expect(() => grant('2')).toThrow(/UNIQUE|PRIMARY/);
    expect(() => override('grant', '2')).toThrow(/UNIQUE|PRIMARY/);
  });

  it.each([
    "INSERT INTO plans VALUES ('other', 'Pro', NULL)",
    "INSERT INTO plans VALUES (NULL, 'Null', NULL)",
    "INSERT INTO capabilities VALUES ('a', 'number', NULL, NULL)",
    "INSERT INTO capabilities VALUES ('a', 'enum', NULL, NULL)",
    "INSERT INTO capabilities VALUES ('a', 'enum', '[]', NULL)",
    "INSERT INTO capabilities VALUES ('a', 'enum', '{}', NULL)",
    "INSERT INTO capabilities VALUES ('a', 'enum', 'gold', NULL)",
    "INSERT INTO capabilities VALUES ('a', 'boolean', '[\"x\"]', NULL)",
    "INSERT INTO accounts VALUES ('a', 'A', 'missing')",
    "INSERT INTO plan_grants VALUES ('pro', 'missing', 'true', 0)",
    "INSERT INTO plan_grants VALUES ('missing', 'portfolios.max', '1', 0)",
    "INSERT INTO account_overrides VALUES ('missing', 'portfolios.max', 'revoke', NULL, 0)",
    "INSERT INTO account_overrides VALUES ('acct_000001', 'missing', 'revoke', NULL, 0)",
    "INSERT INTO policy_history VALUES (1, 'x', NULL, 'plan', 'pro', 'missing', 'create', NULL, '{}', NULL)",
    "INSERT INTO policy_history VALUES (1, 'x', NULL, 'user', 'pro', 'portfolios.max', 'create', NULL, '{}', NULL)",
    "INSERT INTO capabilities VALUES ('a', 'enum', '[\"x\"]' || char(0) || 'junk', NULL)",
    "DELETE FROM plans WHERE id = 'pro'",
  ])('rejects %s', (sql) => {
    expect(() => db.exec(sql)).toThrow(/constraint/i);
  });
});

describe('history', () => {
  const snapshot = '{"value":1}';

  it('accepts each operation with its snapshots', () => {
    history('create', null, snapshot);
    history('update', snapshot, snapshot);
    history('delete', snapshot, null);
    expect(historyCount()).toBe(3);
  });

  it.each([
    ['create', snapshot, snapshot],
    ['create', null, null],
    ['update', null, snapshot],
    ['update', snapshot, null],
    ['delete', snapshot, snapshot],
    ['delete', null, null],
    ['create', null, '1'],
    ['create', null, '[]'],
    ['create', null, '{}\u0000junk'],
    ['update', '1', snapshot],
    ['update', '{}\u0000', snapshot],
    ['create', null, 'not json'],
    ['replace', snapshot, snapshot],
  ])('rejects %s with before=%s after=%s', (operation, before, after) => {
    expect(() => history(operation, before, after)).toThrow(/CHECK/);
  });

  it('cannot be updated, deleted or replaced', () => {
    history('create', null, snapshot);
    const before = db.prepare('SELECT * FROM policy_history').all();
    for (const sql of [
      "UPDATE policy_history SET reason = 'x'",
      'DELETE FROM policy_history',
      `INSERT OR REPLACE INTO policy_history
         (id, at, subject_kind, subject_id, capability_key, operation, "after")
       VALUES (1, 'x', 'plan', 'pro', 'portfolios.max', 'create', '{}')`,
    ]) {
      expect(() => db.exec(sql)).toThrow(/append-only/);
    }
    expect(db.prepare('SELECT * FROM policy_history').all()).toStrictEqual(before);
  });

  it.each([3, '7'])('refuses a supplied ID %j below the latest', (id) => {
    history('create', null, snapshot);
    db.prepare("UPDATE sqlite_sequence SET seq = 99 WHERE name = 'policy_history'").run();
    history('create', null, snapshot);
    expect(() =>
      db
        .prepare(
          `INSERT INTO policy_history
             (id, at, subject_kind, subject_id, capability_key, operation, "after")
           VALUES (?, 'x', 'plan', 'pro', 'portfolios.max', 'create', '{}')`,
        )
        .run(id),
    ).toThrow(/must increase/);
    expect(historyCount()).toBe(2);
  });

  it('refuses the ID after the safe bound, and the whole transaction rolls back', () => {
    history('create', null, snapshot);
    db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = 'policy_history'").run(MAX - 1);
    expect(history('create', null, snapshot).lastInsertRowid).toBe(MAX);
    const mutate = db.transaction(() => {
      grant('1');
      history('create', null, snapshot);
    });
    expect(() => mutate.immediate()).toThrow(/CHECK|full/);
    expect(db.prepare('SELECT count(*) FROM plan_grants').pluck().get()).toBe(0);
    expect(historyCount()).toBe(2);
  });
});
