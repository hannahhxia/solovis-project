/** An independent process holds a write lock and declares its release. */
import Database from 'better-sqlite3';
import { once } from 'node:events';

const [file = '', milliseconds = '0', release = 'timed'] = process.argv.slice(2);
const db = new Database(file);
try {
  db.exec('BEGIN IMMEDIATE');
  process.stdout.write('locked\n');
  const timer = new Promise<void>((resolve) => setTimeout(resolve, Number(milliseconds)));
  if (release === 'acknowledged') {
    await Promise.all([
      timer,
      once(process.stdin, 'data', { signal: AbortSignal.timeout(10_000) }),
    ]);
    process.stdin.pause();
  } else {
    await timer;
  }
  db.exec('ROLLBACK');
  process.stdout.write('released\n');
} finally {
  db.close();
}
