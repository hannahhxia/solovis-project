/**
 * Offline initialization (O14). The database is built in a private directory
 * beside the target and published with a hard link, which never replaces an
 * existing file. Nothing exists at the target until the database is complete.
 *
 * Needs a local filesystem that supports hard links.
 */
import { linkSync, lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openDatabase } from './connection.js';
import { applyMigrations } from './migrate.js';
import { insertSeed } from './seed/insert.js';
import { fingerprintSeed, type SeedManifest } from './seed/manifest.js';
import { assertReady } from './startup.js';

export class InitializationError extends Error {
  override readonly name = 'InitializationError';
}

export interface InitializeOptions {
  readonly target: string;
  readonly manifest: SeedManifest;
  /** Also write the manifest as JSON here. The file must not exist. */
  readonly manifestPath?: string | undefined;
  /** Test seams: induce a failure or line up two initializers. */
  readonly beforeCheckpoint?: (temporaryDatabase: string) => void;
  readonly beforePublish?: () => void;
  readonly link?: (existing: string, created: string) => void;
}

const SIDECARS = ['', '-wal', '-shm', '-journal'];
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EMLINK']);

const codeOf = (error: unknown): string =>
  error instanceof Error && 'code' in error ? String(error.code) : '';

/** True for anything at the path, including an empty file or a dangling symlink. */
function exists(file: string): boolean {
  return lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

function refuseExisting(target: string): void {
  for (const suffix of SIDECARS) {
    if (exists(target + suffix)) {
      throw new InitializationError(`${target + suffix} already exists; nothing was changed`);
    }
  }
}

function build(temporary: string, options: InitializeOptions): void {
  const db = openDatabase(temporary, { create: true });
  try {
    db.transaction(() => {
      applyMigrations(db);
      insertSeed(db, options.manifest);
    }).immediate();
    assertReady(db);
    options.beforeCheckpoint?.(temporary);
    const [result] = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number; log: number }[];
    if (result?.busy !== 0 || result.log !== 0) {
      throw new InitializationError('the write-ahead log could not be checkpointed');
    }
  } finally {
    db.close();
  }
  if ((lstatSync(`${temporary}-wal`, { throwIfNoEntry: false })?.size ?? 0) > 0) {
    throw new InitializationError('a write-ahead log remained after closing');
  }
}

function publish(
  temporary: string,
  target: string,
  link: (existing: string, created: string) => void,
): void {
  try {
    link(temporary, target);
  } catch (error) {
    if (codeOf(error) === 'EEXIST') {
      throw new InitializationError(`${target} already exists; nothing was changed`);
    }
    if (NO_HARD_LINKS.has(codeOf(error))) {
      throw new InitializationError('this filesystem cannot publish without replacing files', {
        cause: error,
      });
    }
    throw error;
  }
}

export function initializeDatabase(options: InitializeOptions): { fingerprint: string } {
  // The driver trims file names, which would open a different file.
  if (options.target !== options.target.trim() || options.target === '') {
    throw new InitializationError('the database path is empty or has surrounding spaces');
  }
  const target = path.resolve(options.target);
  const directory = path.dirname(target);
  mkdirSync(directory, { recursive: true });
  refuseExisting(target);

  const workspace = mkdtempSync(path.join(directory, '.init-'));
  let writtenManifest: string | undefined;
  try {
    const temporary = path.join(workspace, 'database.sqlite3');
    build(temporary, options);
    options.beforePublish?.();
    refuseExisting(target);
    if (options.manifestPath !== undefined) {
      writeFileSync(options.manifestPath, JSON.stringify(options.manifest), { flag: 'wx' });
      writtenManifest = options.manifestPath;
    }
    publish(temporary, target, options.link ?? linkSync);
    writtenManifest = undefined;
    return { fingerprint: fingerprintSeed(options.manifest) };
  } finally {
    // Only what this call created.
    if (writtenManifest !== undefined) rmSync(writtenManifest, { force: true });
    rmSync(workspace, { recursive: true, force: true });
  }
}
