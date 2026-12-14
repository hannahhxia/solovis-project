/**
 * HTTP-facing contract pieces: routes, path parameters, query strings and
 * headers (D14, O03, O11). Route templates use Fastify's `:param` syntax;
 * builders produce concrete paths for clients and tests.
 *
 * Query parameters arrive as strings. The `*QueryString` schemas check their
 * syntax (and reject unknown or repeated parameters, which a querystring parser
 * turns into arrays); the `parse*Query` helpers then convert them, apply ranges
 * and defaults, and report every problem found.
 */
import { Type, type Static } from 'typebox';
import type { ValidationIssue } from './errors.js';
import { SubjectKind } from './policy.js';
import {
  AccountId,
  CapabilityKey,
  DEFAULT_PAGE_LIMIT,
  Identifier,
  IDENTIFIER_PATTERN,
  MAX_PAGE_LIMIT,
  NO_NUL_PATTERN,
  PlanId,
  strictObject,
} from './primitives.js';
import {
  CANONICAL_UNSIGNED_DECIMAL_PATTERN,
  normalizeSearch,
  parseCanonicalSafeInteger,
} from './text.js';

export const API_PREFIX = '/v1';
/** `Cache-Control` value on every API response, errors included (D14). */
export const CACHE_CONTROL_NO_STORE = 'no-store';
/** Optional simulated actor header (D14). Not authentication. */
export const ACTING_AS_HEADER = 'x-acting-as';

export const ROUTES = {
  evaluation: '/v1/accounts/:accountId/entitlements/:capabilityKey',
  capabilities: '/v1/capabilities',
  plans: '/v1/plans',
  plan: '/v1/plans/:planId',
  planGrant: '/v1/plans/:planId/grants/:capabilityKey',
  planGrantRemove: '/v1/plans/:planId/grants/:capabilityKey/remove',
  accounts: '/v1/accounts',
  account: '/v1/accounts/:accountId',
  override: '/v1/accounts/:accountId/overrides/:capabilityKey',
  overrideRemove: '/v1/accounts/:accountId/overrides/:capabilityKey/remove',
  history: '/v1/history',
  actors: '/v1/actors',
  healthLive: '/health/live',
  healthReady: '/health/ready',
} as const;

/** The process is answering (O21). */
export const LiveResponse = strictObject({ status: Type.Literal('ok') });
export type LiveResponse = Static<typeof LiveResponse>;

/** An authoritative read succeeded. Otherwise the route answers 503. */
export const ReadyResponse = strictObject({ status: Type.Literal('ready') });
export type ReadyResponse = Static<typeof ReadyResponse>;

const IDENTIFIER_RE = new RegExp(IDENTIFIER_PATTERN);

/**
 * A path segment from an identifier. Anything outside the identifier grammar
 * throws: percent-encoding alone cannot stop `.`/`..` (or `%2e%2e`, which URL
 * parsers decode) from changing the route.
 */
function seg(identifier: string): string {
  if (!IDENTIFIER_RE.test(identifier)) {
    throw new TypeError('Path segment must match the identifier grammar (D13).');
  }
  return identifier;
}

/** Concrete request paths. Each argument must be a valid identifier, or the builder throws. */
export const paths = {
  evaluation: (accountId: string, capabilityKey: string) =>
    `${API_PREFIX}/accounts/${seg(accountId)}/entitlements/${seg(capabilityKey)}`,
  capabilities: () => `${API_PREFIX}/capabilities`,
  plans: () => `${API_PREFIX}/plans`,
  plan: (planId: string) => `${API_PREFIX}/plans/${seg(planId)}`,
  planGrant: (planId: string, capabilityKey: string) =>
    `${API_PREFIX}/plans/${seg(planId)}/grants/${seg(capabilityKey)}`,
  planGrantRemove: (planId: string, capabilityKey: string) =>
    `${API_PREFIX}/plans/${seg(planId)}/grants/${seg(capabilityKey)}/remove`,
  accounts: () => `${API_PREFIX}/accounts`,
  account: (accountId: string) => `${API_PREFIX}/accounts/${seg(accountId)}`,
  override: (accountId: string, capabilityKey: string) =>
    `${API_PREFIX}/accounts/${seg(accountId)}/overrides/${seg(capabilityKey)}`,
  overrideRemove: (accountId: string, capabilityKey: string) =>
    `${API_PREFIX}/accounts/${seg(accountId)}/overrides/${seg(capabilityKey)}/remove`,
  history: () => `${API_PREFIX}/history`,
  actors: () => `${API_PREFIX}/actors`,
} as const;

// ---------------------------------------------------------------------------
// Path parameters
// ---------------------------------------------------------------------------

export const EvaluationParams = strictObject({
  accountId: AccountId,
  capabilityKey: CapabilityKey,
});
export type EvaluationParams = Static<typeof EvaluationParams>;
export const PlanParams = strictObject({ planId: PlanId });
export type PlanParams = Static<typeof PlanParams>;
export const PlanGrantParams = strictObject({ planId: PlanId, capabilityKey: CapabilityKey });
export type PlanGrantParams = Static<typeof PlanGrantParams>;
export const AccountParams = strictObject({ accountId: AccountId });
export type AccountParams = Static<typeof AccountParams>;
export const OverrideParams = strictObject({ accountId: AccountId, capabilityKey: CapabilityKey });
export type OverrideParams = Static<typeof OverrideParams>;

// ---------------------------------------------------------------------------
// Query strings
// ---------------------------------------------------------------------------

const CanonicalDecimalString = Type.String({ pattern: CANONICAL_UNSIGNED_DECIMAL_PATTERN });

/** Raw `GET /v1/accounts` query: `search`, `limit`, `offset`. */
export const AccountListQueryString = strictObject({
  search: Type.Optional(Type.String({ pattern: NO_NUL_PATTERN })),
  limit: Type.Optional(CanonicalDecimalString),
  offset: Type.Optional(CanonicalDecimalString),
});
export type AccountListQueryString = Static<typeof AccountListQueryString>;

/** Raw `GET /v1/history` query: `subjectKind` and `subjectId` as a pair, `before`, `limit`. */
export const HistoryListQueryString = strictObject({
  subjectKind: Type.Optional(SubjectKind),
  subjectId: Type.Optional(Identifier),
  before: Type.Optional(CanonicalDecimalString),
  limit: Type.Optional(CanonicalDecimalString),
});
export type HistoryListQueryString = Static<typeof HistoryListQueryString>;

export interface AccountListQuery {
  /** Trimmed search text; empty means browse all. */
  search: string;
  limit: number;
  offset: number;
}

export interface HistoryListQuery {
  subject: { kind: SubjectKind; id: string } | null;
  /** Exclusive upper bound on history ID, or `null` for the newest page. */
  before: number | null;
  limit: number;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: ValidationIssue[] };

function parseLimit(raw: string | undefined, issues: ValidationIssue[]): number {
  if (raw === undefined) return DEFAULT_PAGE_LIMIT;
  const value = parseCanonicalSafeInteger(raw);
  if (value === undefined || value < 1 || value > MAX_PAGE_LIMIT) {
    issues.push({
      path: '/query/limit',
      message: `must be an integer from 1 to ${String(MAX_PAGE_LIMIT)}`,
    });
    return DEFAULT_PAGE_LIMIT;
  }
  return value;
}

/** Convert a raw account list query into typed values (O11). */
export function parseAccountListQuery(raw: AccountListQueryString): ParseResult<AccountListQuery> {
  const issues: ValidationIssue[] = [];
  let search = '';
  if (raw.search !== undefined) {
    const result = normalizeSearch(raw.search);
    if (result.ok) search = result.value;
    else issues.push({ path: '/query/search', message: result.message });
  }
  const limit = parseLimit(raw.limit, issues);
  let offset = 0;
  if (raw.offset !== undefined) {
    const value = parseCanonicalSafeInteger(raw.offset);
    if (value === undefined) {
      issues.push({ path: '/query/offset', message: 'must be a non-negative safe integer' });
    } else {
      offset = value;
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: { search, limit, offset } };
}

/** Convert a raw history list query into typed values (O11). */
export function parseHistoryListQuery(raw: HistoryListQueryString): ParseResult<HistoryListQuery> {
  const issues: ValidationIssue[] = [];
  let subject: HistoryListQuery['subject'] = null;
  if (raw.subjectKind !== undefined && raw.subjectId !== undefined) {
    subject = { kind: raw.subjectKind, id: raw.subjectId };
  } else if (raw.subjectKind !== undefined) {
    issues.push({ path: '/query/subjectId', message: 'is required when subjectKind is given' });
  } else if (raw.subjectId !== undefined) {
    issues.push({ path: '/query/subjectKind', message: 'is required when subjectId is given' });
  }
  let before: number | null = null;
  if (raw.before !== undefined) {
    const value = parseCanonicalSafeInteger(raw.before);
    if (value === undefined || value < 1) {
      issues.push({ path: '/query/before', message: 'must be a positive safe integer' });
    } else {
      before = value;
    }
  }
  const limit = parseLimit(raw.limit, issues);
  return issues.length > 0
    ? { ok: false, issues }
    : { ok: true, value: { subject, before, limit } };
}
