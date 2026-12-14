/** A fresh database in a temporary directory, then the built server over it. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const built = new URL('../../apps/api/dist/', import.meta.url);
const directory = mkdtempSync(path.join(tmpdir(), 'entitlements-browser-'));
process.on('exit', () => {
  rmSync(directory, { recursive: true, force: true });
});

const database = path.join(directory, 'browser.sqlite3');
execFileSync(process.execPath, [
  fileURLToPath(new URL('cli/db-init.js', built)),
  '--database',
  database,
]);
process.env['ENTITLEMENTS_DB_PATH'] = database;
await import(new URL('main.js', built).href);
