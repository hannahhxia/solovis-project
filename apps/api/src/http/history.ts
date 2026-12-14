/** `GET /v1/history` (D14, O11). There is no route that changes history. */
import {
  HistoryListQueryString,
  HistoryListResponse,
  ROUTES,
  ReadErrorResponse,
  parseHistoryListQuery,
} from '@solovis/shared';
import type { FastifyPluginCallbackTypebox } from '@fastify/type-provider-typebox';
import type { HistoryService } from '../services/history.js';
import { sendError } from './errors.js';
import { refuseBadEncoding } from './query.js';

export const historyRoutes: FastifyPluginCallbackTypebox<{ service: HistoryService }> = (
  app,
  { service },
  done,
) => {
  refuseBadEncoding(app);
  app.get(
    ROUTES.history,
    {
      schema: {
        querystring: HistoryListQueryString,
        response: {
          200: HistoryListResponse,
          400: ReadErrorResponse,
          404: ReadErrorResponse,
          500: ReadErrorResponse,
          503: ReadErrorResponse,
        },
      },
    },
    (request, reply) => {
      const query = parseHistoryListQuery(request.query);
      if (!query.ok) {
        sendError(reply, 'validation_failed', { issues: query.issues });
        return undefined;
      }
      const result = service.list(query.value);
      if (result.status === 'ok') return result.body;
      sendError(reply, result.status);
      return undefined;
    },
  );
  done();
};
