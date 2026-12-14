/**
 * Server entry point (O18): check configuration and database before listening;
 * on a signal, stop accepting, drain, then close the database.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { ACTORS, HOST, SHUTDOWN_TIMEOUT_MS, readConfig } from './config.js';
import { createShutdown } from './lifecycle.js';
import { collectMetrics } from './metrics.js';
import { createHealthRepository } from './persistence/health.js';
import { createEvaluationRepository } from './persistence/evaluation.js';
import { createHistoryRepository } from './persistence/history.js';
import { createReadRepository } from './persistence/reads.js';
import { describeDatabase, openExistingDatabase } from './persistence/startup.js';
import { createHealthService } from './services/health.js';
import { createEvaluationService } from './services/evaluation.js';
import { createHistoryService } from './services/history.js';
import { createManagementService } from './services/management.js';
import { createReadService } from './services/reads.js';

/** Where `npm run build` leaves the UI, from both `src/` and `dist/`. */
const WEB_ROOT = fileURLToPath(new URL('../../web/dist', import.meta.url));

async function start(): Promise<void> {
  const config = readConfig();
  const db = openExistingDatabase(config.databasePath);
  const built = existsSync(`${WEB_ROOT}/index.html`);
  const app = createApp({
    evaluation: createEvaluationService(createEvaluationRepository(db)),
    management: createManagementService({ db, actors: ACTORS }),
    reads: createReadService({
      catalog: createReadRepository(db),
      actors: ACTORS,
    }),
    history: createHistoryService(createHistoryRepository(db, ACTORS)),
    health: createHealthService(createHealthRepository(db)),
    ...(built ? { webRoot: WEB_ROOT } : {}),
    ...(config.devUiPort === undefined ? {} : { devUiPort: config.devUiPort }),
    logger: true,
  });
  app.log.info(describeDatabase(db), 'database verified');
  if (!built) app.log.warn('the UI is not built: serving the API only');
  const metrics = config.metrics ? collectMetrics() : undefined;
  if (metrics !== undefined) {
    app.addHook('onResponse', (request, reply, done) => {
      // Probes are not workload.
      if (request.routeOptions.url?.startsWith('/health/') !== true) {
        metrics.count(reply.statusCode);
      }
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

  const stop = createShutdown({
    close: () => app.close(),
    timeoutMs: SHUTDOWN_TIMEOUT_MS,
    report: (reason) => {
      app.log.error({ reason }, 'shutdown failed');
    },
    exit: (code) => process.exit(code),
  });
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
