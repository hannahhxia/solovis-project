/**
 * Structural primitives shared by the API and the admin UI (D13, D14, O03).
 *
 * These schemas describe wire shape only. Authoritative checks that depend on
 * stored state (capability type, enum membership, entity existence, revision
 * tokens) belong to the API domain and services, never to this package.
 */
import { Type, type Static, type TProperties } from 'typebox';

/** Largest benefit value, revision and history ID (`Number.MAX_SAFE_INTEGER`, D2/O07). */
export const MAX_SAFE_VALUE = Number.MAX_SAFE_INTEGER;

/** D13 identifier grammar: lowercase ASCII slug, 1 to 128 characters, case-sensitive. */
export const IDENTIFIER_PATTERN = '^[a-z0-9][a-z0-9._-]{0,127}$';
export const IDENTIFIER_MAX_LENGTH = 128;

/** D13 text limits, counted in Unicode code points. */
export const NAME_MAX_CODE_POINTS = 200;
export const DESCRIPTION_MAX_CODE_POINTS = 1000;
export const ENUM_OPTION_MAX_CODE_POINTS = 128;
/** D13/O09: reason length after trimming. */
export const REASON_MAX_CODE_POINTS = 500;
/** D14/O11: account search length after trimming. */
export const SEARCH_MAX_CODE_POINTS = 200;

/** D14/O11 page limits for account search and history. */
export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;

/**
 * Building blocks for free text: no NUL and no unpaired surrogate. A surrogate
 * pair (an emoji, say) is accepted whether or not the validator compiles the
 * pattern with the `u` flag. Each run of ordinary characters is separated by a
 * pair, so matching stays linear.
 */
const PLAIN = '[^\\u0000\\uD800-\\uDFFF]';
const PAIR = '[\\uD800-\\uDBFF][\\uDC00-\\uDFFF]';
const TEXT_TAIL = `${PLAIN}*(?:${PAIR}${PLAIN}*)*`;

/**
 * Pattern for well-formed text that must contain a non-whitespace character and
 * no NUL. The leading `\s*` can only give back whitespace, which the next class
 * rejects immediately. `\s` matches the set `String.prototype.trim` removes.
 */
export const NONBLANK_NO_NUL_PATTERN = `^\\s*(?:[^\\s\\u0000\\uD800-\\uDFFF]|${PAIR})${TEXT_TAIL}$`;
/** Well-formed nonempty text with no NUL or leading or trailing trim whitespace. */
export const TRIMMED_NO_NUL_PATTERN = `^(?!\\s)(?![\\s\\S]*\\s(?![\\s\\S]))(?=[\\s\\S])${TEXT_TAIL}(?![\\s\\S])`;
/** Pattern for well-formed text that must not contain NUL. */
export const NO_NUL_PATTERN = `^${TEXT_TAIL}$`;

/**
 * Object schema that rejects unknown properties. Every object in the wire
 * contract, including every union branch, uses this (O03).
 */
export function strictObject<const P extends TProperties>(properties: P) {
  return Type.Object(properties, { additionalProperties: false });
}

/** Reference-entity identifier (plan ID, account ID, capability key, actor ID). */
export const Identifier = Type.String({
  pattern: IDENTIFIER_PATTERN,
  minLength: 1,
  maxLength: IDENTIFIER_MAX_LENGTH,
});
export type Identifier = Static<typeof Identifier>;

export const PlanId = Identifier;
export type PlanId = Identifier;
export const AccountId = Identifier;
export type AccountId = Identifier;
export const CapabilityKey = Identifier;
export type CapabilityKey = Identifier;
/**
 * Simulated, unauthenticated administrator identity (D3). Uses the identifier
 * grammar so it is header-safe; membership in the configured list is checked by
 * the API.
 */
export const ActorId = Identifier;
export type ActorId = Identifier;

/** Integer from 0 to `Number.MAX_SAFE_INTEGER` inclusive. */
export const NonNegativeSafeInteger = Type.Integer({ minimum: 0, maximum: MAX_SAFE_VALUE });
export type NonNegativeSafeInteger = Static<typeof NonNegativeSafeInteger>;

/** Integer from 1 to `Number.MAX_SAFE_INTEGER` inclusive. */
export const PositiveSafeInteger = Type.Integer({ minimum: 1, maximum: MAX_SAFE_VALUE });
export type PositiveSafeInteger = Static<typeof PositiveSafeInteger>;

/** Per-entry revision token. Seeded entries are 0; later entries equal their history ID (D13 I4). */
export const Revision = NonNegativeSafeInteger;
export type Revision = NonNegativeSafeInteger;

/** Global policy revision: highest committed history ID, 0 before any change (D6, O24). */
export const PolicyRevision = NonNegativeSafeInteger;
export type PolicyRevision = NonNegativeSafeInteger;

/** History entry ID, allocated by the server (D13). */
export const HistoryId = PositiveSafeInteger;
export type HistoryId = PositiveSafeInteger;

/** Boolean benefit: only `true`; false is a revoke or an absent grant (D2). */
export const BooleanBenefit = Type.Literal(true);
/** Integer benefit: 0 to `Number.MAX_SAFE_INTEGER`, zero included (D2). */
export const IntegerBenefit = NonNegativeSafeInteger;
/** Enum benefit: a nonblank option string. Membership is checked by the API domain. */
export const EnumBenefit = Type.String({
  minLength: 1,
  maxLength: ENUM_OPTION_MAX_CODE_POINTS,
  pattern: NONBLANK_NO_NUL_PATTERN,
});

/**
 * Granted benefit value. Never `false`, `null`, a fraction, a negative or an
 * unsafe integer. Whether it matches the capability type is a domain rule.
 */
export const BenefitValue = Type.Union([BooleanBenefit, IntegerBenefit, EnumBenefit]);
export type BenefitValue = Static<typeof BenefitValue>;

/** Display name: nonblank, at most 200 code points (D13). */
export const Name = Type.String({
  minLength: 1,
  maxLength: NAME_MAX_CODE_POINTS,
  pattern: NONBLANK_NO_NUL_PATTERN,
});
export type Name = Static<typeof Name>;

/** Capability description: at most 1000 code points (D13). */
export const Description = Type.String({
  maxLength: DESCRIPTION_MAX_CODE_POINTS,
  pattern: NO_NUL_PATTERN,
});
export type Description = Static<typeof Description>;

/** One enum option: nonblank, at most 128 code points (D13). */
export const EnumOption = EnumBenefit;
export type EnumOption = Static<typeof EnumOption>;

/** Nonempty list of distinct enum options (D13). */
export const EnumOptions = Type.Array(EnumOption, { minItems: 1, uniqueItems: true });
export type EnumOptions = Static<typeof EnumOptions>;

/**
 * Mutation reason as it appears in a request body: contains a non-whitespace
 * character and no NUL. The full rule (trimmed, 1 to 500 code points,
 * well-formed Unicode) is applied by `normalizeReason` after schema validation,
 * because JSON Schema cannot express trimming (D13/O09).
 */
export const Reason = Type.String({ minLength: 1, pattern: NONBLANK_NO_NUL_PATTERN });
export type Reason = Static<typeof Reason>;

/** Server-generated UTC timestamp in `Date.prototype.toISOString()` form. */
export const UTC_TIMESTAMP_PATTERN =
  '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$';
export const UtcTimestamp = Type.String({ pattern: UTC_TIMESTAMP_PATTERN });
export type UtcTimestamp = Static<typeof UtcTimestamp>;
