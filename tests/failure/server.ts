/**
 * Test-only server process: the real app on an existing database, with the
 * write transaction's seams wired to faults that the parent test arms over IPC.
 * No production code enables any of this.
 */
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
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

const [databasePath, barriers] = process.argv.slice(2);
if (databasePath === undefined || barriers === undefined) throw new Error('usage: db barriers');

export type Point =
  'afterHistory' | 'afterPolicy' | 'beforeCommit' | 'afterCommit' | 'beforeRollback';
export type Action = 'throw' | 'pause' | 'die';

const armed = new Map<Point, Action>();
const cell = new Int32Array(new SharedArrayBuffer(4));
/** Blocks this thread, and so the transaction it is inside. */
const block = (milliseconds: number) => Atomics.wait(cell, 0, 0, milliseconds);

function hit(point: Point): void {
  const action = armed.get(point);
  if (action === undefined) return;
  armed.delete(point);
  writeFileSync(path.join(barriers as string, `${point}.reached`), '');
  if (action === 'throw') throw new Error(`injected fault at ${point}`);
  if (action === 'die') {
    process.kill(process.pid, 'SIGKILL');
    block(10_000);
  }
  while (!existsSync(path.join(barriers as string, `${point}.release`))) block(5);
}

const db = openExistingDatabase(databasePath);
const app = createApp({
  evaluation: createEvaluationService(createEvaluationRepository(db)),
  management: createManagementService({
    db,
    actors: ACTORS,
    hooks: {
      afterHistory: () => {
        hit('afterHistory');
      },
      afterPolicy: () => {
        hit('afterPolicy');
      },
      beforeCommit: () => {
        hit('beforeCommit');
      },
      afterCommit: () => {
        hit('afterCommit');
      },
      beforeRollback: () => {
        hit('beforeRollback');
      },
    },
  }),
  reads: createReadService({ catalog: createReadRepository(db), actors: ACTORS }),
  history: createHistoryService(createHistoryRepository(db, ACTORS)),
  logger: true,
});

process.on('message', (message: { point: Point; action: Action }) => {
  armed.set(message.point, message.action);
  process.send?.({ armed: message.point });
});
process.on('SIGTERM', () => {
  void app.close().then(() => {
    db.close();
    process.exit(0);
  });
});

const address = await app.listen({ host: HOST, port: 0 });
process.send?.({ ready: address });
