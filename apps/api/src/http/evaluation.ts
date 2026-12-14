import {
  EvaluationParams,
  EvaluationResponse,
  ROUTES,
  ReadErrorResponse,
  strictObject,
} from '@solovis/shared';
import type { FastifyPluginCallbackTypebox } from '@fastify/type-provider-typebox';
import type { EvaluationService } from '../services/evaluation.js';
import { sendError } from './errors.js';

export const evaluationRoutes: FastifyPluginCallbackTypebox<{ service: EvaluationService }> = (
  app,
  { service },
  done,
) => {
  app.get(
    ROUTES.evaluation,
    {
      schema: {
        params: EvaluationParams,
        querystring: strictObject({}),
        response: {
          200: EvaluationResponse,
          400: ReadErrorResponse,
          404: ReadErrorResponse,
          500: ReadErrorResponse,
          503: ReadErrorResponse,
        },
      },
    },
    (request, reply) => {
      const { accountId, capabilityKey } = request.params;
      const result = service.evaluate(accountId, capabilityKey);
      if (result.status === 'ok') return result.body;
      sendError(reply, result.status);
      return undefined;
    },
  );
  done();
};
