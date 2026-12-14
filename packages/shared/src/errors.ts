/**
 * Uniform error envelope `{error: {code, message, details}}` (D14, D16 O16–O18).
 *
 * `details` is an object, empty when there is nothing to add. Mutation errors
 * also carry `details.outcome`:
 * - `not_committed`: rejected before mutation, or rollback confirmed; no policy
 *   or history change.
 * - `unknown`: commit or rollback could not be established; reconcile by reading
 *   the entry and its history, never by blind retry.
 */
import { Type, type Static, type TSchema } from 'typebox';
import { GrantEntry, OverrideEntry } from './policy.js';
import { strictObject } from './primitives.js';

/** D14 application error codes. */
export const APPLICATION_ERROR_CODES = [
  'validation_failed',
  'account_not_found',
  'capability_not_found',
  'plan_not_found',
  'already_exists',
  'revision_conflict',
  'storage_unavailable',
  'internal_error',
] as const;

/**
 * Codes for standard HTTP protocol errors that D14 says use "the corresponding
 * status with a consistent safe envelope where the framework permits".
 * Malformed JSON is `validation_failed`, not a protocol error.
 */
export const PROTOCOL_ERROR_CODES = [
  'route_not_found',
  'forbidden',
  'request_timeout',
  'payload_too_large',
  'unsupported_media_type',
] as const;

export type ApplicationErrorCode = (typeof APPLICATION_ERROR_CODES)[number];
export type ProtocolErrorCode = (typeof PROTOCOL_ERROR_CODES)[number];
export type ErrorCode = ApplicationErrorCode | ProtocolErrorCode;

/** HTTP status for every error code. */
export const ERROR_STATUS = {
  validation_failed: 400,
  account_not_found: 404,
  capability_not_found: 404,
  plan_not_found: 404,
  already_exists: 409,
  revision_conflict: 409,
  storage_unavailable: 503,
  internal_error: 500,
  route_not_found: 404,
  forbidden: 403,
  request_timeout: 408,
  payload_too_large: 413,
  unsupported_media_type: 415,
} as const satisfies Record<ErrorCode, number>;

export const MUTATION_OUTCOMES = ['not_committed', 'unknown'] as const;
export const MutationOutcome = Type.Union([Type.Literal('not_committed'), Type.Literal('unknown')]);
export type MutationOutcome = Static<typeof MutationOutcome>;

const NotCommitted = Type.Literal('not_committed');

/**
 * One validation problem. `path` is a JSON Pointer (RFC 6901) into the request
 * viewed as `{params, query, headers, body}`, for example `/body/value`,
 * `/query/limit` or `/headers/x-acting-as`; `/body` covers malformed JSON.
 * Messages are safe and never echo submitted reasons.
 */
export const ValidationIssue = strictObject({
  path: Type.String(),
  message: Type.String({ minLength: 1 }),
});
export type ValidationIssue = Static<typeof ValidationIssue>;

const message = Type.String({ minLength: 1 });
const issues = Type.Array(ValidationIssue, { minItems: 1 });
const NotFoundCode = Type.Union([
  Type.Literal('account_not_found'),
  Type.Literal('capability_not_found'),
  Type.Literal('plan_not_found'),
]);
const ServiceCode = Type.Union([
  Type.Literal('storage_unavailable'),
  Type.Literal('internal_error'),
]);
/** Protocol rejections made before any handler runs, so nothing was attempted. */
const PreHandlerCode = Type.Union([
  Type.Literal('route_not_found'),
  Type.Literal('forbidden'),
  Type.Literal('payload_too_large'),
  Type.Literal('unsupported_media_type'),
]);
const TimeoutCode = Type.Literal('request_timeout');
const ProtocolCode = Type.Union([...PreHandlerCode.anyOf, TimeoutCode]);

// ---------------------------------------------------------------------------
// Read errors (evaluation and management GETs): no `outcome`, because nothing
// was attempted that could commit.
// ---------------------------------------------------------------------------

export const ReadErrorBody = Type.Union([
  strictObject({
    code: Type.Literal('validation_failed'),
    message,
    details: strictObject({ issues }),
  }),
  strictObject({ code: NotFoundCode, message, details: strictObject({}) }),
  strictObject({ code: ServiceCode, message, details: strictObject({}) }),
  strictObject({ code: ProtocolCode, message, details: strictObject({}) }),
]);
export type ReadErrorBody = Static<typeof ReadErrorBody>;

/** Error response for evaluation and management reads. */
export const ReadErrorResponse = strictObject({ error: ReadErrorBody });
export type ReadErrorResponse = Static<typeof ReadErrorResponse>;

// ---------------------------------------------------------------------------
// Mutation errors (PUT and remove): `outcome` is always present (D14, D16 O16).
// `not_committed` only when rejection or rollback is confirmed; storage,
// internal and timeout failures may be `unknown`. Clients treat a missing or
// unrecognized acknowledgement as unknown and never retry automatically.
// Conflict details carry the route's own entry type.
// ---------------------------------------------------------------------------

function mutationErrorBody<const E extends TSchema>(entry: E) {
  return Type.Union([
    strictObject({
      code: Type.Literal('validation_failed'),
      message,
      details: strictObject({ issues, outcome: NotCommitted }),
    }),
    strictObject({ code: NotFoundCode, message, details: strictObject({ outcome: NotCommitted }) }),
    /** Conditional create found an entry: `currentEntry` is that entry. */
    strictObject({
      code: Type.Literal('already_exists'),
      message,
      details: strictObject({ currentEntry: entry, outcome: NotCommitted }),
    }),
    /** Expected entry missing or stale: the authoritative entry, or `null` when absent. */
    strictObject({
      code: Type.Literal('revision_conflict'),
      message,
      details: strictObject({
        currentEntry: Type.Union([entry, Type.Null()]),
        outcome: NotCommitted,
      }),
    }),
    strictObject({
      code: ServiceCode,
      message,
      details: strictObject({ outcome: MutationOutcome }),
    }),
    strictObject({
      code: PreHandlerCode,
      message,
      details: strictObject({ outcome: NotCommitted }),
    }),
    /** A timeout does not imply the transaction was cancelled (D16 O16). */
    strictObject({
      code: TimeoutCode,
      message,
      details: strictObject({ outcome: MutationOutcome }),
    }),
  ]);
}

export const PlanGrantMutationErrorBody = mutationErrorBody(GrantEntry);
export type PlanGrantMutationErrorBody = Static<typeof PlanGrantMutationErrorBody>;
/** Error response for plan grant PUT and remove. Remove never returns `already_exists`. */
export const PlanGrantMutationErrorResponse = strictObject({ error: PlanGrantMutationErrorBody });
export type PlanGrantMutationErrorResponse = Static<typeof PlanGrantMutationErrorResponse>;

export const OverrideMutationErrorBody = mutationErrorBody(OverrideEntry);
export type OverrideMutationErrorBody = Static<typeof OverrideMutationErrorBody>;
/** Error response for override PUT and remove. Remove never returns `already_exists`. */
export const OverrideMutationErrorResponse = strictObject({ error: OverrideMutationErrorBody });
export type OverrideMutationErrorResponse = Static<typeof OverrideMutationErrorResponse>;

// ---------------------------------------------------------------------------
// Any error the API can return, for clients that handle the envelope generically.
// Routes declare the specific read or mutation schema above.
// ---------------------------------------------------------------------------

export const ErrorBody = Type.Union([
  ReadErrorBody,
  PlanGrantMutationErrorBody,
  OverrideMutationErrorBody,
]);
export type ErrorBody = Static<typeof ErrorBody>;

/** D14 error envelope `{error: {code, message, details}}`. */
export const ErrorResponse = strictObject({ error: ErrorBody });
export type ErrorResponse = Static<typeof ErrorResponse>;
