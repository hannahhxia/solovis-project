/**
 * Strict JSON mutation bodies (D13): valid UTF-8, no prototype keys, and
 * `value` and `expectedRevision` numbers written as canonical unsigned safe
 * integers. The raw token is checked, because parsing alone would round
 * `9007199254740991.4` or `1e-400` to an acceptable number.
 */
import { parseCanonicalSafeInteger, type ValidationIssue } from '@solovis/shared';
import sjson from 'secure-json-parse';

const NUMERIC_FIELDS = new Set(['value', 'expectedRevision']);
const utf8 = new TextDecoder('utf-8', { fatal: true });

export class BodyError extends Error {
  override readonly name = 'BodyError';
  readonly issues: ValidationIssue[];
  constructor(issues: ValidationIssue[]) {
    super('The request body could not be accepted');
    this.issues = issues;
  }
}

interface ReviverContext {
  readonly source?: string;
}

export function parseMutationBody(raw: Buffer): unknown {
  /** For each object, its numeric fields that were not written canonically. */
  const unacceptable = new WeakMap<object, string[]>();
  function reviver(this: object, key: string, value: unknown, context?: ReviverContext): unknown {
    if (NUMERIC_FIELDS.has(key) && typeof value === 'number') {
      // No source text means it cannot be checked: refuse.
      const source = context?.source;
      if (source === undefined || parseCanonicalSafeInteger(source) === undefined) {
        unacceptable.set(this, [...(unacceptable.get(this) ?? []), key]);
      }
    }
    return value;
  }

  let parsed: unknown;
  try {
    parsed = sjson.parse(utf8.decode(raw), reviver, {
      protoAction: 'error',
      constructorAction: 'error',
    }) as unknown;
  } catch {
    throw new BodyError([{ path: '/body', message: 'is not acceptable JSON' }]);
  }
  const keys = typeof parsed === 'object' && parsed !== null ? unacceptable.get(parsed) : undefined;
  if (keys !== undefined) {
    throw new BodyError(
      keys.map((key) => ({
        path: `/body/${key}`,
        message: 'must be written as a non-negative safe integer',
      })),
    );
  }
  return parsed;
}
