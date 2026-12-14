/**
 * The error envelope for reads and framework rejections (D14). Messages are
 * fixed text: no SQL, stack, stored value or request content.
 */
import type { ErrorCode, MutationOutcome, PolicyEntry, ValidationIssue } from '@solovis/shared';
import { ERROR_STATUS } from '@solovis/shared';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { failureCategory, isStorageUnavailable } from '../persistence/failures.js';

const MESSAGES: Record<ErrorCode, string> = {
  validation_failed: 'The request is not valid',
  account_not_found: 'No such account',
  capability_not_found: 'No such capability',
  plan_not_found: 'No such plan',
  already_exists: 'The entry already exists',
  revision_conflict: 'The entry has changed',
  storage_unavailable: 'Policy storage is unavailable',
  internal_error: 'Internal error',
  route_not_found: 'Route not found',
  forbidden: 'Forbidden',
  request_timeout: 'The request timed out',
  payload_too_large: 'The request body is too large',
  unsupported_media_type: 'Unsupported media type',
};

export interface ErrorDetails {
  readonly issues?: ValidationIssue[];
  readonly currentEntry?: PolicyEntry | null;
  readonly outcome?: MutationOutcome;
}

/** The methods that edit policy. Their errors say whether anything was committed. */
export const isEdit = (method: string | undefined): boolean =>
  method === 'PUT' || method === 'POST';

/** An edit to a path that is not a route cannot have committed anything. */
export const unrouted = (request: { readonly is404: boolean; readonly method: string }) =>
  request.is404 && isEdit(request.method) ? ({ outcome: 'not_committed' } as const) : {};

export function errorBody(code: ErrorCode, details: ErrorDetails = {}) {
  return { error: { code, message: MESSAGES[code], details } };
}

const sent = new WeakMap<FastifyReply, { code: ErrorCode; outcome?: unknown }>();

/** The safe parts of an error already sent: its code and any edit outcome. */
export const errorSent = (reply: FastifyReply) => sent.get(reply);

export function sendError(
  reply: FastifyReply,
  code: ErrorCode,
  details: ErrorDetails = {},
): FastifyReply {
  const outcome = 'outcome' in details ? details.outcome : undefined;
  sent.set(reply, { code, ...(outcome === undefined ? {} : { outcome }) });
  return reply.code(ERROR_STATUS[code]).send(errorBody(code, details));
}

const CONTEXTS: Record<string, string> = { querystring: 'query' };

export function issuesOf(error: FastifyError): ValidationIssue[] {
  const context = error.validationContext ?? 'body';
  const root = `/${CONTEXTS[context] ?? context}`;
  const issues = (error.validation ?? []).map((item) => ({
    path: `${root}${item.instancePath}`,
    message: item.message ?? 'is not valid',
  }));
  return issues.length > 0 ? issues : [{ path: root, message: 'is not valid' }];
}

export function handleError(
  error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  if (error.validation !== undefined) {
    return sendError(reply, 'validation_failed', { issues: issuesOf(error), ...unrouted(request) });
  }
  const status = error.statusCode ?? 500;
  if (status === 413) return sendError(reply, 'payload_too_large', unrouted(request));
  if (status === 415) return sendError(reply, 'unsupported_media_type', unrouted(request));
  if (status === 408) return sendError(reply, 'request_timeout', unrouted(request));
  if (status >= 400 && status < 500) {
    const issues = [{ path: '/body', message: 'could not be read' }];
    return sendError(reply, 'validation_failed', { issues, ...unrouted(request) });
  }
  const code = isStorageUnavailable(error) ? 'storage_unavailable' : 'internal_error';
  request.log.error({ category: failureCategory(error), route: request.routeOptions.url }, code);
  return sendError(reply, code, unrouted(request));
}
