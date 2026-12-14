/**
 * The real app for the checkpoint experiment (M5-T06): automatic checkpointing
 * is off, so that the WAL accumulates, and the parent asks for one checkpoint
 * at a chosen moment. It runs on this process's one connection and event loop,
 * where an automatic checkpoint would. No production code does any of this.
 */
import { createApp } from '../../apps/api/src/app.js';
import { ACTORS, HOST } from '../../apps/api/src/config.js';
import { createEvaluationRepository } from '../../apps/api/src/persistence/evaluation.js';
import { createHistoryRepository } from '../../apps/api/src/persistence/history.js';
import { createReadRepository } from '../../apps/api/src/persistence/reads.js';
import { openExistingDatabase } from '../../apps/api/src/persistence/startup.js';
import { createEvaluationService } from '../../apps/api/src/services/evaluation.js';
import { createHistoryService } from '../../apps/api/src/services/history.js';
import { createManagementService } from '../../apps/api/src/services/management.js';
import { createReadService } from '../../apps/api/src/services/reads.js';

const [databasePath] = process.argv.slice(2);
if (databasePath === undefined) throw new Error('usage: <database>');

/** `PASSIVE` is what SQLite's automatic checkpoint does; `TRUNCATE` resets between trials. */
export type Command = 'passive' | 'truncate' | 'none';

export interface Checkpointed {
  readonly command: Command;
  readonly start: string;
  readonly end: string;
  readonly result: { busy: number; log: number; checkpointed: number } | null;
}

const db = openExistingDatabase(databasePath);
db.pragma('wal_autocheckpoint = 0');
const app = createApp({
  evaluation: createEvaluationService(createEvaluationRepository(db)),
  management: createManagementService({ db, actors: ACTORS }),
  reads: createReadService({ catalog: createReadRepository(db), actors: ACTORS }),
  history: createHistoryService(createHistoryRepository(db, ACTORS)),
  logger: true,
});

process.on('message', (command: Command) => {
  const start = process.hrtime.bigint();
  const rows =
    command === 'none'
      ? null
      : (db.pragma(`wal_checkpoint(${command.toUpperCase()})`) as Checkpointed['result'][]);
  const end = process.hrtime.bigint();
  const done: Checkpointed = {
    command,
    start: String(start),
    end: String(end),
    result: rows?.[0] ?? null,
  };
  process.send?.(done);
});
process.on('SIGTERM', () => {
  void app.close().then(() => {
    db.close();
    process.exit(0);
  });
});

const settings = Object.fromEntries(
  [
    'journal_mode',
    'synchronous',
    'fullfsync',
    'checkpoint_fullfsync',
    'busy_timeout',
    'wal_autocheckpoint',
    'page_size',
  ].map((name) => [name, db.pragma(name, { simple: true })]),
);
const address = await app.listen({ host: HOST, port: 0 });
process.send?.({ ready: address, settings });
