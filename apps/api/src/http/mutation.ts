/**
 * Plan grant and override PUT and remove (D14). Every error says whether the edit was
 * `not_committed`, or that this is `unknown` (D16 O16). Anything unexpected is
 * unknown: it may have happened after the commit.
 */
import {
  ACTING_AS_HEADER,
  OverrideMutationErrorResponse,
  OverrideMutationResponse,
  OverrideParams,
  OverridePutRequest,
  PlanGrantMutationErrorResponse,
  PlanGrantMutationResponse,
  PlanGrantParams,
  PlanGrantPutRequest,
  ROUTES,
  RemoveMutationResponse,
  RemoveRequest,
  strictObject,
} from '@solovis/shared';
import type { FastifyPluginCallbackTypebox } from '@fastify/type-provider-typebox';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { failureCategory, isStorageUnavailable } from '../persistence/failures.js';
import type { createManagementService, EditOutcome } from '../services/management.js';
import { BodyError, parseMutationBody } from './body.js';
import { issuesOf, sendError } from './errors.js';

export type ManagementService = ReturnType<typeof createManagementService>;

const NOT_COMMITTED = { outcome: 'not_committed' } as const;

/** Requests whose edit has been attempted: nothing after that is a refusal. */
const attempted = new WeakSet<FastifyRequest>();

function handleMutationError(
  error: FastifyError | BodyError,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  const refuse = (issues: BodyError['issues']) =>
    sendError(reply, 'validation_failed', { issues, ...NOT_COMMITTED });
  const tried = attempted.has(request);
  if (!tried) {
    if (error instanceof BodyError) return refuse(error.issues);
    if (error.validation !== undefined) return refuse(issuesOf(error));
  }
  const status = tried || error instanceof BodyError ? 500 : (error.statusCode ?? 500);
  if (status === 413) return sendError(reply, 'payload_too_large', NOT_COMMITTED);
  if (status === 415) return sendError(reply, 'unsupported_media_type', NOT_COMMITTED);
  if (status >= 400 && status < 500) {
    return refuse([{ path: '/body', message: 'could not be read' }]);
  }
  const code = isStorageUnavailable(error) ? 'storage_unavailable' : 'internal_error';
  request.log.error({ category: failureCategory(error), route: request.routeOptions.url }, code);
  return sendError(reply, code, { outcome: 'unknown' });
}

/** Logged when it happens, so that a lost response does not lose the record. */
function logEdit(outcome: string, request: FastifyRequest, reply: FastifyReply): void {
  const route = request.routeOptions.url;
  const ms = Math.round(reply.elapsedTime);
  const status = reply.statusCode;
  request.log.info({ route, method: request.method, status, outcome, ms }, 'edit');
}

function answer(outcome: EditOutcome, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  if (outcome.status === 'committed') {
    const { created, entry, policyRevision } = outcome;
    reply.code(created ? 201 : 200);
    logEdit('committed', request, reply);
    return reply.send({ changed: true, entry, policyRevision });
  }
  if (outcome.status === 'no_op') {
    const { entry, policyRevision } = outcome;
    reply.code(200);
    logEdit('no_op', request, reply);
    return reply.send({ changed: false, entry, policyRevision });
  }
  if ('error' in outcome) {
    const route = request.routeOptions.url;
    const committed = outcome.status === 'unknown' ? 'unknown' : 'not_committed';
    const category = failureCategory(outcome.error);
    request.log.error({ category, route, outcome: committed }, outcome.code);
    return sendError(reply, outcome.code, { outcome: committed });
  }
  if (outcome.code === 'validation_failed') {
    return sendError(reply, outcome.code, { issues: outcome.issues, ...NOT_COMMITTED });
  }
  if ('currentEntry' in outcome) {
    const { code, currentEntry } = outcome;
    return sendError(reply, code, { currentEntry, ...NOT_COMMITTED });
  }
  return sendError(reply, outcome.code, NOT_COMMITTED);
}

const actorOf = (request: FastifyRequest): string | null => {
  const header = request.headers[ACTING_AS_HEADER];
  return header === undefined ? null : String(header);
};

const errorSchemas = <S>(schema: S) => ({
  400: schema,
  404: schema,
  409: schema,
  413: schema,
  415: schema,
  500: schema,
  503: schema,
});

export const mutationRoutes: FastifyPluginCallbackTypebox<{ service: ManagementService }> = (
  app,
  { service },
  done,
) => {
  // Fail at startup, not per request, if raw number text is unavailable (D13).
  parseMutationBody(Buffer.from('{"value":1}'));
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, parsed) => {
    try {
      parsed(null, parseMutationBody(body as Buffer));
    } catch (error) {
      parsed(error instanceof Error ? error : new Error('parse failed'));
    }
  });
  app.setErrorHandler(handleMutationError);

  app.put(
    ROUTES.planGrant,
    {
      schema: {
        params: PlanGrantParams,
        querystring: strictObject({}),
        body: PlanGrantPutRequest,
        response: {
          200: PlanGrantMutationResponse,
          201: PlanGrantMutationResponse,
          ...errorSchemas(PlanGrantMutationErrorResponse),
        },
      },
    },
    (request, reply) => {
      const { planId, capabilityKey } = request.params;
      const { value, expectedRevision, reason } = request.body;
      attempted.add(request);
      const outcome = service.edit({
        subjectKind: 'plan',
        subjectId: planId,
        capabilityKey,
        after: { value },
        expectedRevision,
        actor: actorOf(request),
        reason: reason ?? null,
      });
      answer(outcome, request, reply);
    },
  );

  app.put(
    ROUTES.override,
    {
      schema: {
        params: OverrideParams,
        querystring: strictObject({}),
        body: OverridePutRequest,
        response: {
          200: OverrideMutationResponse,
          201: OverrideMutationResponse,
          ...errorSchemas(OverrideMutationErrorResponse),
        },
      },
    },
    (request, reply) => {
      const { accountId, capabilityKey } = request.params;
      const body = request.body;
      attempted.add(request);
      const outcome = service.edit({
        subjectKind: 'account',
        subjectId: accountId,
        capabilityKey,
        after:
          body.effect === 'grant' ? { effect: 'grant', value: body.value } : { effect: 'revoke' },
        expectedRevision: body.expectedRevision,
        actor: actorOf(request),
        reason: body.reason ?? null,
      });
      answer(outcome, request, reply);
    },
  );

  app.post(
    ROUTES.planGrantRemove,
    {
      schema: {
        params: PlanGrantParams,
        querystring: strictObject({}),
        body: RemoveRequest,
        response: {
          200: RemoveMutationResponse,
          ...errorSchemas(PlanGrantMutationErrorResponse),
        },
      },
    },
    (request, reply) => {
      const { planId, capabilityKey } = request.params;
      const { expectedRevision, reason } = request.body;
      attempted.add(request);
      const outcome = service.edit({
        subjectKind: 'plan',
        subjectId: planId,
        capabilityKey,
        after: null,
        expectedRevision,
        actor: actorOf(request),
        reason: reason ?? null,
      });
      answer(outcome, request, reply);
    },
  );

  app.post(
    ROUTES.overrideRemove,
    {
      schema: {
        params: OverrideParams,
        querystring: strictObject({}),
        body: RemoveRequest,
        response: {
          200: RemoveMutationResponse,
          ...errorSchemas(OverrideMutationErrorResponse),
        },
      },
    },
    (request, reply) => {
      const { accountId, capabilityKey } = request.params;
      const { expectedRevision, reason } = request.body;
      attempted.add(request);
      const outcome = service.edit({
        subjectKind: 'account',
        subjectId: accountId,
        capabilityKey,
        after: null,
        expectedRevision,
        actor: actorOf(request),
        reason: reason ?? null,
      });
      answer(outcome, request, reply);
    },
  );
  done();
};
