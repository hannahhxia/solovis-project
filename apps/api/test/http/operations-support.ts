/** A full application over a demo database, listening, with its log captured. */
import { once } from 'node:events';
import { closeSync, openSync, writeSync } from 'node:fs';
import { connect } from 'node:net';
import { Writable } from 'node:stream';
import { demoDatabase } from '../../../../tests/support/policy-db.js';
import { createApp } from '../../src/app.js';
import { openDatabase } from '../../src/persistence/connection.js';
import { createEvaluationRepository } from '../../src/persistence/evaluation.js';
import { createHealthRepository } from '../../src/persistence/health.js';
import { createHistoryRepository } from '../../src/persistence/history.js';
import { createReadRepository } from '../../src/persistence/reads.js';
import { createEvaluationService } from '../../src/services/evaluation.js';
import { createHealthService } from '../../src/services/health.js';
import { createHistoryService } from '../../src/services/history.js';
import { createManagementService, type ManagementHooks } from '../../src/services/management.js';
import { createReadService } from '../../src/services/reads.js';
import { ACTORS } from './read-support.js';

export type LogLine = Record<string, unknown>;

export interface HarnessOptions {
  readonly hooks?: ManagementHooks;
  readonly devUiPort?: number;
  /** Damages the closed database file before the application opens it. */
  readonly damage?: (demo: ReturnType<typeof demoDatabase>) => void;
}

/** Overwrites the first page of a table or index, as a failing disk might. */
export const damage =
  (object: string) =>
  ({ db, file }: ReturnType<typeof demoDatabase>): void => {
    const root = db
      .prepare('SELECT rootpage FROM sqlite_schema WHERE name = ?')
      .pluck()
      .get(object);
    const size = Number(db.pragma('page_size', { simple: true }));
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.close();
    const handle = openSync(file, 'r+');
    writeSync(handle, Buffer.alloc(size, 0xff), 0, size, (Number(root) - 1) * size);
    closeSync(handle);
  };

export function operationsHarness({ hooks = {}, damage, devUiPort }: HarnessOptions = {}) {
  const demo = demoDatabase();
  damage?.(demo);
  const db = openDatabase(demo.file);
  let log = '';
  const app = createApp({
    evaluation: createEvaluationService(createEvaluationRepository(db)),
    management: createManagementService({ db, actors: ACTORS, hooks }),
    reads: createReadService({ catalog: createReadRepository(db), actors: ACTORS }),
    history: createHistoryService(createHistoryRepository(db, ACTORS)),
    health: createHealthService(createHealthRepository(db)),
    ...(devUiPort === undefined ? {} : { devUiPort }),
    logger: {
      level: 'info',
      stream: new Writable({
        write(chunk: Buffer, _encoding, done) {
          log += chunk.toString();
          done();
        },
      }),
    },
  });
  return {
    app,
    db,
    file: demo.file,
    log: () => log,
    lines: (): LogLine[] =>
      log
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as LogLine),
    async get(url: string) {
      const response = await app.inject({ method: 'GET', url });
      return { status: response.statusCode, body: response.json<unknown>() };
    },
    async listen(): Promise<number> {
      await app.listen({ host: '127.0.0.1', port: 0 });
      const address = app.server.address();
      return typeof address === 'object' && address !== null ? address.port : 0;
    },
    /** Sends raw bytes and returns everything answered until the server closes. */
    async raw(port: number, bytes: string): Promise<string> {
      const socket = connect(port, '127.0.0.1', () => socket.write(bytes));
      let answer = '';
      socket.on('data', (chunk: Buffer) => (answer += chunk.toString()));
      socket.on('error', () => undefined);
      await once(socket, 'close');
      return answer;
    },
    async shutdown(): Promise<void> {
      await app.close();
      db.close();
      demo.close();
    },
  };
}
