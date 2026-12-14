/**
 * Server entry point (O18): check configuration and database before listening;
 * on a signal, stop accepting, drain, then close the database.
 */
import { createApp } from './app.js';
import { ACTORS, HOST, SHUTDOWN_TIMEOUT_MS, readConfig } from './config.js';
import { collectMetrics } from './metrics.js';
import { createEvaluationRepository } from './persistence/evaluation.js';
import { createHistoryRepository } from './persistence/history.js';
import { createReadRepository } from './persistence/reads.js';
import { openExistingDatabase } from './persistence/startup.js';
import { createEvaluationService } from './services/evaluation.js';
import { createHistoryService } from './services/history.js';
import { createManagementService } from './services/management.js';
import { createReadService } from './services/reads.js';

async function start(): Promise<void> {
  const config = readConfig();
  const db = openExistingDatabase(config.databasePath);
  const app = createApp({
    evaluation: createEvaluationService(createEvaluationRepository(db)),
    management: createManagementService({ db, actors: ACTORS }),
    reads: createReadService({
      catalog: createReadRepository(db),
      actors: ACTORS,
    }),
    history: createHistoryService(createHistoryRepository(db)),
    logger: true,
  });
  const metrics = config.metrics ? collectMetrics() : undefined;
  if (metrics !== undefined) {
    app.addHook('onResponse', (_request, reply, done) => {
      metrics.count(reply.statusCode);
      done();
    });
  }
  app.addHook('onClose', (_instance, done) => {
    if (metrics !== undefined) {
      process.stdout.write(`metrics ${JSON.stringify(metrics.report())}\n`);
    }
    db.close();
    app.log.info({ databaseOpen: db.open }, 'stopped');
    done();
  });

  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
    app.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  try {
    await app.listen({ host: HOST, port: config.port });
  } catch (error) {
    await app.close();
    throw error;
  }
}

start().catch((error: unknown) => {
  // Name and message only: these are our own startup errors, or the listener's.
  const reason = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
  process.stderr.write(`startup failed: ${reason}\n`);
  process.exitCode = 1;
});
