/** An independent process that holds the write lock for a stated time. */
import Database from 'better-sqlite3';

const [file = '', milliseconds = '0'] = process.argv.slice(2);
const db = new Database(file);
db.exec('BEGIN IMMEDIATE');
process.stdout.write('locked\n');
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(milliseconds));
db.exec('ROLLBACK');
db.close();
