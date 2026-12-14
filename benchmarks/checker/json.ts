/** Strict reading of recorded JSON (O26): nothing is rounded, merged or ignored. */
import { isDeepStrictEqual } from 'node:util';

type Reviver = (key: string, value: unknown, context: { source?: string }) => unknown;
const parseWithSource = JSON.parse as (text: string, reviver: Reviver) => unknown;

/** A string literal in text that has already parsed as JSON. */
const STRING_LITERAL = /"(?:[^"\\]+|\\.)*"/g;

/** Object members in a parsed value, at any depth. */
function members(value: unknown): number {
  if (typeof value !== 'object' || value === null) return 0;
  const items: unknown[] = Object.values(value);
  let count = Array.isArray(value) ? 0 : items.length;
  for (const item of items) count += members(item);
  return count;
}

/**
 * Parse, refusing any number that is not a canonical safe integer, so none is
 * rounded, and any repeated object key, which `JSON.parse` would silently drop.
 */
export function parseExact(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const value = parseWithSource(text, (_key, item, context) => {
      if (
        typeof item === 'number' &&
        (!Number.isSafeInteger(item) || context.source !== String(item))
      ) {
        throw new SyntaxError('non-canonical number');
      }
      return item;
    });
    // Outside strings, a colon appears once for each member written.
    const written = text.replace(STRING_LITERAL, '').split(':').length - 1;
    return written === members(value) ? { ok: true, value } : { ok: false };
  } catch {
    return { ok: false };
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An object with exactly these keys. */
export function hasKeys(value: unknown, ...keys: string[]): value is Record<string, unknown> {
  return isRecord(value) && isDeepStrictEqual(Object.keys(value).sort(), keys.sort());
}
