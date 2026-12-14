import path from 'node:path';

/** `ENTITLEMENTS_DB_PATH`, or `var/entitlements.sqlite3` under the working directory. */
export function databasePath(env: NodeJS.ProcessEnv = process.env): string {
  return env['ENTITLEMENTS_DB_PATH'] ?? path.resolve('var', 'entitlements.sqlite3');
}

/** The driver trims file names, so surrounding spaces would open a different file. */
export function isUsablePath(file: string): boolean {
  return file !== '' && file === file.trim();
}
