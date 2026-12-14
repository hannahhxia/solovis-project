// M1-T06: offline initialization and the startup check, on real files.
import { spawn } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import BetterSqlite3 from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  InitializationError,
  initializeDatabase,
} from '../../apps/api/src/persistence/initialize.js';
import { generateSeed } from '../../apps/api/src/persistence/seed/generate.js';
import { InvalidSeedError, fingerprintSeed } from '../../apps/api/src/persistence/seed/manifest.js';
import {
  DatabaseNotReadyError,
  openExistingDatabase,
} from '../../apps/api/src/persistence/startup.js';
import { parseSeedManifest } from '../reference/manifest.ts';

const { manifest } = generateSeed('demo');
let directory: string;
let target: string;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'entitlements-init-'));
  target = path.join(directory, 'db.sqlite3');
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

const entries = () => readdirSync(directory).sort();
const code = (name: string) => Object.assign(new Error(name), { code: name });

describe('initialization', () => {
  it('publishes a complete database that passes the startup check', () => {
    const manifestPath = path.join(directory, 'manifest.json');
    const { fingerprint } = initializeDatabase({ target, manifest, manifestPath });

    expect(entries()).toStrictEqual(['db.sqlite3', 'manifest.json']);
    expect(statSync(target).nlink).toBe(1);
    expect(fingerprint).toBe(fingerprintSeed(manifest));
    const written = parseSeedManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
    expect(written).toStrictEqual(manifest);

    const db = openExistingDatabase(target);
    expect(db.prepare('SELECT count(*) FROM accounts').pluck().get()).toBe(40);
    expect(db.prepare('SELECT fingerprint FROM seed_metadata').pluck().get()).toBe(fingerprint);
    db.close();
  });

  it('creates missing parent directories', () => {
    const nested = path.join(directory, 'var', 'db.sqlite3');
    initializeDatabase({ target: nested, manifest });
    expect(existsSync(nested)).toBe(true);
  });

  it.each(['', '-wal', '-shm', '-journal'])(
    'refuses an existing "db.sqlite3%s", even empty, and leaves it',
    (suffix) => {
      writeFileSync(target + suffix, '');
      expect(() => initializeDatabase({ target, manifest })).toThrow(/already exists/);
      expect(entries()).toStrictEqual([`db.sqlite3${suffix}`]);
      expect(statSync(target + suffix).size).toBe(0);
    },
  );

  it.each([
    ['a dangling symlink', () => symlinkSync(path.join(directory, 'nowhere'), target)],
    ['a directory', () => mkdirSync(target)],
  ])('refuses %s', (_, create) => {
    create();
    expect(() => initializeDatabase({ target, manifest })).toThrow(InitializationError);
    expect(entries()).toStrictEqual(['db.sqlite3']);
    expect(existsSync(path.join(directory, 'nowhere'))).toBe(false);
  });

  it('refuses surrounding spaces, which the driver would trim', () => {
    expect(() => initializeDatabase({ target: `${target} `, manifest })).toThrow(
      InitializationError,
    );
    expect(entries()).toStrictEqual([]);
  });

  it('does not replace a manifest, and then publishes no database', () => {
    const manifestPath = path.join(directory, 'manifest.json');
    writeFileSync(manifestPath, 'mine');
    expect(() => initializeDatabase({ target, manifest, manifestPath })).toThrow(
      InitializationError,
    );
    expect(entries()).toStrictEqual(['manifest.json']);
    expect(readFileSync(manifestPath, 'utf8')).toBe('mine');
  });

  it('publishes nothing when the seed is invalid', () => {
    const bad = { ...manifest, planGrants: [...manifest.planGrants, ...manifest.planGrants] };
    expect(() => initializeDatabase({ target, manifest: bad })).toThrow(InvalidSeedError);
    expect(entries()).toStrictEqual([]);
  });

  it('publishes nothing when the checkpoint is blocked by a reader', () => {
    let reader: BetterSqlite3.Database | undefined;
    const beforeCheckpoint = (temporary: string) => {
      reader = new BetterSqlite3(temporary);
      reader.exec('BEGIN');
      reader.prepare('SELECT count(*) FROM plans').get();
    };
    expect(() => initializeDatabase({ target, manifest, hooks: { beforeCheckpoint } })).toThrow(
      /checkpoint/,
    );
    reader?.close();
    expect(entries()).toStrictEqual([]);
  });

  it('publishes nothing when a write-ahead log remains after closing', () => {
    let writer: BetterSqlite3.Database | undefined;
    const afterCheckpoint = (temporary: string) => {
      writer = new BetterSqlite3(temporary);
      writer.exec("UPDATE plans SET name = name || '!'");
    };
    expect(() => initializeDatabase({ target, manifest, hooks: { afterCheckpoint } })).toThrow(
      /write-ahead log remained/,
    );
    writer?.close();
    expect(entries()).toStrictEqual([]);
  });

  it('publishes nothing that would not pass the startup check', () => {
    const custom = { ...manifest, identity: { ...manifest.identity, profile: 'custom' } };
    expect(() => initializeDatabase({ target, manifest: custom })).toThrow(DatabaseNotReadyError);
    expect(entries()).toStrictEqual([]);
  });

  it('publishes by hard link, so the built file gains a name and is not moved', () => {
    let seen: [boolean, number] | undefined;
    const afterPublish = (temporary: string) => {
      const published = lstatSync(target);
      seen = [published.ino === lstatSync(temporary).ino, published.nlink];
    };
    initializeDatabase({ target, manifest, hooks: { afterPublish } });
    expect(seen).toStrictEqual([true, 2]);
  });

  it('does not overwrite a database that appears after the last check', () => {
    const manifestPath = path.join(directory, 'manifest.json');
    const beforeLink = () => {
      writeFileSync(target, 'winner');
    };
    expect(() =>
      initializeDatabase({ target, manifest, manifestPath, hooks: { beforeLink } }),
    ).toThrow(/already exists/);
    expect(readFileSync(target, 'utf8')).toBe('winner');
    expect(entries()).toStrictEqual(['db.sqlite3']);
  });

  it('checks again for sidecars that appear while building', () => {
    const beforePublish = () => {
      writeFileSync(`${target}-wal`, 'theirs');
    };
    expect(() => initializeDatabase({ target, manifest, hooks: { beforePublish } })).toThrow(
      /already exists/,
    );
    expect(entries()).toStrictEqual(['db.sqlite3-wal']);
  });

  it.each(['', '-wal', '-shm', '-journal'])(
    'refuses a manifest path that is the database file "%s"',
    (suffix) => {
      const manifestPath = path.join(directory, `DB.sqlite3${suffix}`);
      expect(() => initializeDatabase({ target, manifest, manifestPath })).toThrow(/manifest path/);
      expect(entries()).toStrictEqual([]);
    },
  );

  it.each(['ENOTSUP', 'EPERM'])('fails safely when hard links give %s', (name) => {
    const beforeLink = () => {
      throw code(name);
    };
    expect(() => initializeDatabase({ target, manifest, hooks: { beforeLink } })).toThrow(
      /cannot publish/,
    );
    expect(entries()).toStrictEqual([]);
  });
});

describe('initialization from separate processes', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));

  function start(name: string) {
    const ready = path.join(directory, `${name}.ready`);
    const child = spawn(
      process.execPath,
      [
        '--conditions=source',
        '--import',
        path.join(here, 'ts-resolve.mjs'),
        path.join(here, 'initialize-child.ts'),
        target,
        ready,
        path.join(directory, 'go'),
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
    }
    const done = new Promise<{ code: number | null; output: string }>((settle) => {
      child.on('close', (exit) => settle({ code: exit, output }));
    });
    return { child, ready, done, output: () => output };
  }

  async function waitFor(initializer: ReturnType<typeof start>) {
    while (!existsSync(initializer.ready)) {
      if (initializer.child.exitCode !== null) throw new Error(initializer.output());
      await new Promise((settle) => setTimeout(settle, 10));
    }
  }

  it('lets exactly one of two concurrent initializers win', async () => {
    const both = [start('a'), start('b')];
    await Promise.all(both.map(waitFor));
    expect(existsSync(target)).toBe(false);
    writeFileSync(path.join(directory, 'go'), '');
    const results = await Promise.all(both.map((initializer) => initializer.done));

    expect(results.map((result) => result.code).sort()).toStrictEqual([0, 1]);
    expect(results.find((result) => result.code === 1)?.output).toMatch(
      /InitializationError: .*already exists/,
    );
    expect(entries()).toStrictEqual(['a.ready', 'b.ready', 'db.sqlite3', 'go']);
    openExistingDatabase(target).close();
  }, 30_000);

  it('leaves no database when an initializer is killed before publishing', async () => {
    const first = start('a');
    await waitFor(first);
    first.child.kill('SIGKILL');
    await first.done;
    expect(existsSync(target)).toBe(false);
    initializeDatabase({ target, manifest });
    openExistingDatabase(target).close();
  }, 30_000);
});

describe('startup check', () => {
  const refuses = () => expect(() => openExistingDatabase(target)).toThrow(DatabaseNotReadyError);

  it('refuses a missing database without creating it', () => {
    refuses();
    expect(entries()).toStrictEqual([]);
  });

  it.each(['', 'not a database'])('refuses a file holding %j and does not change it', (content) => {
    writeFileSync(target, content);
    refuses();
    expect(readFileSync(target, 'utf8')).toBe(content);
  });

  it('does not checkpoint a WAL database that it refuses', () => {
    const source = path.join(directory, 'source.sqlite3');
    const other = new BetterSqlite3(source);
    other.pragma('journal_mode = WAL');
    other.exec('CREATE TABLE t (a); INSERT INTO t VALUES (1)');
    copyFileSync(source, target);
    copyFileSync(`${source}-wal`, `${target}-wal`);
    other.close();
    const before = [readFileSync(target), readFileSync(`${target}-wal`)];
    refuses();
    expect(readFileSync(target)).toStrictEqual(before[0]);
    expect(readFileSync(`${target}-wal`)).toStrictEqual(before[1]);
  });

  it('refuses a path with surrounding spaces rather than trimming it', () => {
    initializeDatabase({ target, manifest });
    expect(() => openExistingDatabase(`${target} `)).toThrow(DatabaseNotReadyError);
  });

  it('refuses a foreign database without switching it to WAL or migrating it', () => {
    const other = new BetterSqlite3(target);
    other.exec('CREATE TABLE t (a)');
    other.close();
    const before = readFileSync(target);
    refuses();
    expect(readFileSync(target).equals(before)).toBe(true);
  });

  it.each([
    ['a dropped trigger', 'DROP TRIGGER policy_history_no_update'],
    ['a dropped index', 'DROP INDEX accounts_by_name'],
    ['an extra table', 'CREATE TABLE extra (a)'],
    ['an unknown migration', "INSERT INTO schema_migrations VALUES (3, '003-x.sql', 'now')"],
    ['a missing migration record', 'DELETE FROM schema_migrations WHERE version = 2'],
    ['no seed', 'DELETE FROM seed_metadata'],
    ['an unknown profile', "UPDATE seed_metadata SET profile = 'other'"],
    ['another generator version', "UPDATE seed_metadata SET generator_version = '0'"],
    ['a rollback journal', 'PRAGMA journal_mode = DELETE'],
  ])('refuses %s', (_, sql) => {
    initializeDatabase({ target, manifest });
    const db = new BetterSqlite3(target);
    db.exec(sql);
    db.close();
    refuses();
  });

  it('accepts a database with later edits and does not reseed', () => {
    initializeDatabase({ target, manifest });
    const first = openExistingDatabase(target);
    first.exec('DELETE FROM account_overrides');
    first.close();
    const second = openExistingDatabase(target);
    expect(second.prepare('SELECT count(*) FROM account_overrides').pluck().get()).toBe(0);
    second.close();
  });
});
