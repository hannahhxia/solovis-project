/**
 * Application factory. It takes its services, so tests build it against a
 * disposable database. Every response is `no-store`.
 */
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { CACHE_CONTROL_NO_STORE, IDENTIFIER_MAX_LENGTH, ROUTES } from '@solovis/shared';
import Fastify, { LogController, type FastifyServerOptions } from 'fastify';
import { errorSent, handleError, isEdit, sendError, unrouted } from './http/errors.js';
import { createConnectionGuard } from './http/protocol.js';
import { evaluationRoutes } from './http/evaluation.js';
import { healthRoutes } from './http/health.js';
import { historyRoutes } from './http/history.js';
import { mutationRoutes, type ManagementService } from './http/mutation.js';
import { isApiPath, PAGE_ROUTE, pageRoutes } from './http/pages.js';
import { readRoutes } from './http/read.js';
import { createLocalGuard, SECURITY_HEADERS } from './http/security.js';
import type { EvaluationService } from './services/evaluation.js';
import type { HealthService } from './services/health.js';
import type { HistoryService } from './services/history.js';
import type { ReadService } from './services/reads.js';

export const BODY_LIMIT_BYTES = 16 * 1024;
export const RECEIVE_TIMEOUT_MS = 10_000;
export const KEEP_ALIVE_TIMEOUT_MS = 5_000;
/** How often Node looks for late requests; its default of 30 s would hide the timeout. */
const TIMEOUT_CHECK_INTERVAL_MS = 1_000;

const MANAGEMENT_READS = new Set<string>([
  ROUTES.capabilities,
  ROUTES.plans,
  ROUTES.plan,
  ROUTES.accounts,
  ROUTES.account,
  ROUTES.history,
  ROUTES.actors,
]);

export interface AppOptions {
  readonly evaluation: EvaluationService;
  /** Without it the application is read-only. */
  readonly management?: ManagementService;
  /** Catalog, detail and search reads. */
  readonly reads?: ReadService;
  readonly history?: HistoryService;
  readonly health?: HealthService;
  /** Directory of the built UI. Without it only the API is served. */
  readonly webRoot?: string;
  /** Also accept the development UI's origin (D17). */
  readonly devUiPort?: number;
  /** Off by default. Request bodies, actors and reasons are never logged. */
  readonly logger?: FastifyServerOptions['logger'];
  /** Shortened only by tests. */
  readonly receiveTimeoutMs?: number;
}

export function createApp({
  evaluation,
  management,
  reads,
  history,
  health,
  webRoot,
  devUiPort,
  logger = false,
  receiveTimeoutMs = RECEIVE_TIMEOUT_MS,
}: AppOptions) {
  const refusalOf = createLocalGuard(devUiPort);
  // Only codes and statuses: a rejected request's bytes may hold anything.
  const connections = createConnectionGuard((rejection) => {
    app.log.info(rejection, 'request rejected');
  });
  const app = Fastify({
    logger,
    // Fastify's own lines quote the raw URL.
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: BODY_LIMIT_BYTES,
    requestTimeout: receiveTimeoutMs,
    // Node's own answer to a missing `Host` has no envelope; the guard refuses it.
    http: {
      connectionsCheckingInterval: TIMEOUT_CHECK_INTERVAL_MS,
      requireHostHeader: false,
    },
    // Failures before there is a request to answer.
    clientErrorHandler: (error, socket) => {
      connections.reject(error, socket);
    },
    // A request that arrives while draining is served, not refused.
    return503OnClosing: false,
    keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS,
    // Over-long identifiers must reach the schema, to be a 400 and not a 404.
    routerOptions: { maxParamLength: IDENTIFIER_MAX_LENGTH * 8 },
    // Fastify's defaults coerce, drop unknown fields and fill in values.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, useDefaults: false } },
    // A URL the router cannot take apart.
    frameworkErrors: (_error, request, reply) => {
      if (connections.isBlocked(request.raw)) {
        reply.hijack();
        return;
      }
      reply.header('cache-control', CACHE_CONTROL_NO_STORE).headers(SECURITY_HEADERS);
      const issues = [{ path: '/params', message: 'could not be read' }];
      const outcome = isEdit(request.method) ? ({ outcome: 'not_committed' } as const) : {};
      request.log.info({ method: request.method, status: 400, ...outcome }, 'request rejected');
      void sendError(reply, 'validation_failed', { issues, ...outcome });
    },
  }).withTypeProvider<TypeBoxTypeProvider>();
  app.server.headersTimeout = receiveTimeoutMs;
  app.server.on('checkExpectation', connections.rejectExpectation);
  app.server.prependListener('request', (request, response) => {
    connections.observe(request, response);
  });

  app.addHook('onRequest', (request, reply, done) => {
    if (connections.isBlocked(request.raw)) {
      reply.hijack();
      return;
    }
    reply.header('cache-control', CACHE_CONTROL_NO_STORE).headers(SECURITY_HEADERS);
    // Before the body is read, so a refused edit is never parsed or run.
    // Only a page may be linked to from another site. The page route also
    // matches unknown API paths, which are judged by their own address.
    const route = request.routeOptions.url;
    const matched = route === PAGE_ROUTE ? `/${(request.params as { '*': string })['*']}` : route;
    const page = matched !== undefined && !isApiPath(matched.slice(1));
    const refusal = refusalOf(request.raw, !page);
    if (refusal !== null) {
      request.log.info({ reason: refusal }, 'refused by the local guard');
      const outcome = isEdit(request.method) ? ({ outcome: 'not_committed' } as const) : {};
      void sendError(reply, 'forbidden', outcome);
      return;
    }
    done();
  });
  // Successful evaluations are not logged: it would distort load (O21).
  app.addHook('onResponse', (request, reply, done) => {
    const failed = reply.statusCode >= 400;
    if (failed || MANAGEMENT_READS.has(request.routeOptions.url ?? '')) {
      request.log.info(
        {
          route: request.routeOptions.url ?? null,
          method: request.method,
          status: reply.statusCode,
          ms: Math.round(reply.elapsedTime),
          ...errorSent(reply),
        },
        failed ? 'request failed' : 'management read',
      );
    }
    done();
  });
  // A request already being received when closing began would otherwise keep
  // its connection alive, and delay shutdown, after it is answered.
  let closing = false;
  app.addHook('preClose', (done) => {
    closing = true;
    done();
  });
  app.addHook('onSend', (_request, reply, payload, done) => {
    if (closing) reply.header('connection', 'close');
    done(null, payload);
  });
  app.setErrorHandler(handleError);
  app.setNotFoundHandler((request, reply) =>
    sendError(reply, 'route_not_found', unrouted(request)),
  );
  app.register(evaluationRoutes, { service: evaluation });
  if (health !== undefined) {
    app.register(healthRoutes, { service: health, draining: () => closing });
  }
  if (reads !== undefined) app.register(readRoutes, { service: reads });
  if (history !== undefined) app.register(historyRoutes, { service: history });
  if (management !== undefined) app.register(mutationRoutes, { service: management });
  if (webRoot !== undefined) app.register(pageRoutes, { root: webRoot });
  return app;
}
