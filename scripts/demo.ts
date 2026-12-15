/**
 * One command to see the application: `npm run demo`.
 *
 * Builds, creates the demo database only if there is none, then starts the server in
 * the foreground. It never replaces or edits an existing database (`db:init` refuses to
 * as well). Stop with Ctrl-C. `ENTITLEMENTS_PORT` and `ENTITLEMENTS_DB_PATH` work as for
 * `npm start`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);

const database = process.env['ENTITLEMENTS_DB_PATH'] ?? path.join('var', 'entitlements.sqlite3');
const port = process.env['ENTITLEMENTS_PORT'] ?? '3000';

function step(title: string, command: string, args: string[]): void {
  console.log(`\n> ${title}`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`\ndemo stopped: "${title}" failed.`);
    process.exit(result.status ?? 1);
  }
}

step('Build', 'npm', ['run', 'build']);

if (existsSync(database)) {
  console.log(`\n> Using the existing database ${database}`);
  console.log('  For fresh demo data, move it away or point ENTITLEMENTS_DB_PATH at a new file.');
} else {
  step('Create the demo database', process.execPath, ['apps/api/dist/cli/db-init.js']);
}

console.log(`\n> Starting the server. Open http://127.0.0.1:${port} (Ctrl-C stops it)\n`);
const server = spawn(process.execPath, ['apps/api/dist/main.js'], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.kill(signal));
}
server.on('exit', (code, signal) => {
  process.exit(code ?? (signal === null ? 1 : 0));
});
