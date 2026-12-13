/**
 * Pure structural helpers for canonical integer tokens and bounded text (D13, D14, O09, O11).
 * No I/O, no state, no policy semantics.
 */
import { MAX_SAFE_VALUE, REASON_MAX_CODE_POINTS, SEARCH_MAX_CODE_POINTS } from './primitives.js';

/**
 * Canonical unsigned decimal integer syntax: `0` or `[1-9][0-9]*`. No sign,
 * leading zeros, fraction, exponent or whitespace. Used for numeric JSON
 * tokens in mutation bodies (checked from the raw source text) and for numeric
 * query parameters.
 */
export const CANONICAL_UNSIGNED_DECIMAL_PATTERN = '^(0|[1-9][0-9]*)$';
const CANONICAL_UNSIGNED_DECIMAL = /^(?:0|[1-9][0-9]*)$/;
const MAX_SAFE_DIGITS = String(MAX_SAFE_VALUE).length;

/** True when `token` uses canonical unsigned decimal syntax (any magnitude). */
export function isCanonicalUnsignedDecimal(token: string): boolean {
  return CANONICAL_UNSIGNED_DECIMAL.test(token);
}

/**
 * Parse a canonical unsigned decimal token within the safe-integer range.
 * Returns `undefined` for non-canonical syntax or a value above
 * `Number.MAX_SAFE_INTEGER`; never rounds.
 */
export function parseCanonicalSafeInteger(token: string): number | undefined {
  if (token.length > MAX_SAFE_DIGITS || !isCanonicalUnsignedDecimal(token)) return undefined;
  const value = Number(token);
  return Number.isSafeInteger(value) ? value : undefined;
}

/** Number of Unicode code points (a lone surrogate counts as one). */
export function countCodePoints(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

export type TextResult = { ok: true; value: string } | { ok: false; message: string };

/**
 * Apply the full reason rule to a reason that passed the `Reason` schema:
 * well-formed Unicode, no NUL, 1 to 500 code points after trimming. Returns the
 * trimmed text to store (D13/O09). Callers handle the absent case (omitted
 * reason means SQL NULL).
 */
export function normalizeReason(raw: string): TextResult {
  if (!raw.isWellFormed()) return { ok: false, message: 'must be well-formed Unicode text' };
  if (raw.includes('\u0000')) return { ok: false, message: 'must not contain NUL' };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: false, message: 'must not be blank' };
  if (countCodePoints(trimmed) > REASON_MAX_CODE_POINTS) {
    return { ok: false, message: `must be at most ${String(REASON_MAX_CODE_POINTS)} characters` };
  }
  return { ok: true, value: trimmed };
}

/**
 * Apply the account search rule: well-formed Unicode, no NUL, at most 200 code
 * points after trimming. An empty result means "browse all" (O11).
 */
export function normalizeSearch(raw: string): TextResult {
  if (!raw.isWellFormed()) return { ok: false, message: 'must be well-formed Unicode text' };
  if (raw.includes('\u0000')) return { ok: false, message: 'must not contain NUL' };
  const trimmed = raw.trim();
  if (countCodePoints(trimmed) > SEARCH_MAX_CODE_POINTS) {
    return { ok: false, message: `must be at most ${String(SEARCH_MAX_CODE_POINTS)} characters` };
  }
  return { ok: true, value: trimmed };
}
