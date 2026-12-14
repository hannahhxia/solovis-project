/** `GET /health/live` and `/health/ready` (O21). */
import {
  LiveResponse,
  ROUTES,
  ReadErrorResponse,
  ReadyResponse,
  strictObject,
} from '@solovis/shared';
import type { FastifyPluginCallbackTypebox } from '@fastify/type-provider-typebox';
import { failureCategory } from '../persistence/failures.js';
import type { HealthService } from '../services/health.js';
import { sendError } from './errors.js';

export interface HealthOptions {
  readonly service: HealthService;
  /** True once shutdown has begun. */
  readonly draining: () => boolean;
}

export const healthRoutes: FastifyPluginCallbackTypebox<HealthOptions> = (
  app,
  { service, draining },
  done,
) => {
  app.get(
    ROUTES.healthLive,
    { schema: { querystring: strictObject({}), response: { 200: LiveResponse } } },
    () => ({ status: 'ok' as const }),
  );
  app.get(
    ROUTES.healthReady,
    {
      schema: {
        querystring: strictObject({}),
        response: { 200: ReadyResponse, 400: ReadErrorResponse, 503: ReadErrorResponse },
      },
    },
    (request, reply) => {
      if (!draining()) {
        const state = service.check();
        if (state.ready) return { status: 'ready' as const };
        request.log.error({ category: failureCategory(state.error) }, 'not ready');
      }
      sendError(reply, 'storage_unavailable');
      return undefined;
    },
  );
  done();
};
