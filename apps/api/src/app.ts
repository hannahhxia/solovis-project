/**
 * Application factory. It takes its services, so tests build it against a
 * disposable database. Every response is `no-store`.
 */
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { CACHE_CONTROL_NO_STORE, IDENTIFIER_MAX_LENGTH } from '@solovis/shared';
import Fastify, { type FastifyServerOptions } from 'fastify';
import { handleError, sendError } from './http/errors.js';
import { evaluationRoutes } from './http/evaluation.js';
import type { EvaluationService } from './services/evaluation.js';

export const BODY_LIMIT_BYTES = 16 * 1024;
export const RECEIVE_TIMEOUT_MS = 10_000;
export const KEEP_ALIVE_TIMEOUT_MS = 5_000;

export interface AppOptions {
  readonly evaluation: EvaluationService;
  /** Off by default. Request bodies, actors and reasons are never logged. */
  readonly logger?: FastifyServerOptions['logger'];
}

export function createApp({ evaluation, logger = false }: AppOptions) {
  const app = Fastify({
    logger,
    disableRequestLogging: true,
    bodyLimit: BODY_LIMIT_BYTES,
    requestTimeout: RECEIVE_TIMEOUT_MS,
    keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS,
    // Over-long identifiers must reach the schema, to be a 400 and not a 404.
    routerOptions: { maxParamLength: IDENTIFIER_MAX_LENGTH * 8 },
    // Fastify's defaults coerce, drop unknown fields and fill in values.
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, useDefaults: false } },
    frameworkErrors: (error, request, reply) => {
      reply.header('cache-control', CACHE_CONTROL_NO_STORE);
      void handleError(error, request, reply);
    },
  }).withTypeProvider<TypeBoxTypeProvider>();
  app.server.headersTimeout = RECEIVE_TIMEOUT_MS;

  app.addHook('onRequest', (_request, reply, done) => {
    reply.header('cache-control', CACHE_CONTROL_NO_STORE);
    done();
  });
  // Successful evaluations are not logged: it would distort load (O21).
  app.addHook('onResponse', (request, reply, done) => {
    if (reply.statusCode >= 400) {
      request.log.info(
        {
          route: request.routeOptions.url ?? null,
          method: request.method,
          status: reply.statusCode,
          ms: Math.round(reply.elapsedTime),
        },
        'request failed',
      );
    }
    done();
  });
  app.setErrorHandler(handleError);
  app.setNotFoundHandler((_request, reply) => sendError(reply, 'route_not_found'));
  app.register(evaluationRoutes, { service: evaluation });
  return app;
}
