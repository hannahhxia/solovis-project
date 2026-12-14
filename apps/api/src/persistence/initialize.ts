/**
 * Offline initialization (O14). The database is built in a private directory
 * beside the target and published with a hard link, which never replaces an
 * existing file. Nothing exists at the target until the database is complete.
 *
 * Needs a local filesystem that supports hard links.
 */
import {
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  statSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { openDatabase } from './connection.js';
import { isUsablePath } from './location.js';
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
  /** Write a new JSON manifest, which may remain if later database publication fails. */
  readonly manifestPath?: string | undefined;
  readonly hooks?: InitializeHooks;
}

/** Test seams, to induce a failure or line up two initializers at one point. */
export interface InitializeHooks {
  readonly beforeCheckpoint?: (temporaryDatabase: string) => void;
  readonly afterCheckpoint?: (temporaryDatabase: string) => void;
  /** Before the last check that the target is free. */
  readonly beforePublish?: () => void;
  /** After that check; an error thrown here counts as the link's own. */
  readonly beforeLink?: () => void;
  readonly afterPublish?: (temporaryDatabase: string) => void;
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

/** Filesystem Unicode folding can alias names that JavaScript compares as different. */
function refuseManifestAlias(target: string, manifest: string): void {
  const directory = statSync(path.dirname(target));
  const manifestDirectory = statSync(path.dirname(manifest), { throwIfNoEntry: false });
  if (manifestDirectory?.dev !== directory.dev || manifestDirectory.ino !== directory.ino) return;

  const targetName = path.basename(target);
  const manifestName = path.basename(manifest);
  const ascii = /^[ -~]+$/;
  if (!ascii.test(targetName) || !ascii.test(manifestName)) {
    throw new InitializationError(
      'the manifest path must be in a separate directory when either filename is not ASCII',
    );
  }
  if (SIDECARS.some((suffix) => manifestName.toLowerCase() === targetName.toLowerCase() + suffix)) {
    throw new InitializationError('the manifest path is the database or one of its files');
  }
}

function writeManifest(file: string, manifest: SeedManifest): void {
  try {
    writeFileSync(file, JSON.stringify(manifest), { flag: 'wx' });
  } catch (error) {
    if (codeOf(error) !== 'EEXIST') throw error;
    throw new InitializationError(`${file} already exists; nothing was changed`);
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
    options.hooks?.beforeCheckpoint?.(temporary);
    const [result] = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number; log: number }[];
    if (result?.busy !== 0 || result.log !== 0) {
      throw new InitializationError('the write-ahead log could not be checkpointed');
    }
    options.hooks?.afterCheckpoint?.(temporary);
  } finally {
    db.close();
  }
  if ((lstatSync(`${temporary}-wal`, { throwIfNoEntry: false })?.size ?? 0) > 0) {
    throw new InitializationError('a write-ahead log remained after closing');
  }
}

function publish(temporary: string, target: string, beforeLink?: () => void): void {
  try {
    beforeLink?.();
    // The target itself is checked atomically by linkSync. Check sidecars again
    // after the manifest write. Keep the destination directory under operator
    // control so unrelated writers cannot race this check.
    for (const suffix of SIDECARS.slice(1)) {
      if (exists(target + suffix)) {
        throw new InitializationError(`${target + suffix} already exists; nothing was changed`);
      }
    }
    linkSync(temporary, target);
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
  if (!isUsablePath(options.target)) {
    throw new InitializationError('the database path is empty or has surrounding spaces');
  }
  const target = path.resolve(options.target);
  const directory = path.dirname(target);
  mkdirSync(directory, { recursive: true });
  refuseExisting(target);
  const manifestPath =
    options.manifestPath === undefined ? undefined : path.resolve(options.manifestPath);
  if (manifestPath !== undefined) refuseManifestAlias(target, manifestPath);

  const workspace = mkdtempSync(path.join(directory, '.init-'));
  try {
    const temporary = path.join(workspace, 'database.sqlite3');
    build(temporary, options);
    options.hooks?.beforePublish?.();
    refuseExisting(target);
    if (manifestPath !== undefined) writeManifest(manifestPath, options.manifest);
    publish(temporary, target, options.hooks?.beforeLink);
    options.hooks?.afterPublish?.(temporary);
    return { fingerprint: fingerprintSeed(options.manifest) };
  } finally {
    // A public manifest pathname may now belong to another process. Cleanup
    // is limited to the private workspace.
    rmSync(workspace, { recursive: true, force: true });
  }
}
