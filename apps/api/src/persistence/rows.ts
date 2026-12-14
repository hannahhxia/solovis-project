/**
 * Validated mapping of stored policy (D13, O17), shared by the evaluation read
 * and the write transaction. Data that does not fit the model is an error.
 */
import { Capability, type BenefitValue, type OverrideSnapshot } from '@solovis/shared';
import { Compile } from 'typebox/compile';
import { isValidBenefit } from '../domain/values.js';

/** Names what is wrong, without the stored content. */
export class InvalidStoredDataError extends Error {
  override readonly name = 'InvalidStoredDataError';
}

/** Text is read as bytes, so malformed UTF-8 is seen rather than replaced. */
export const CAPABILITY_COLUMNS = `c.key, c.type, CAST(c.enum_options AS BLOB) AS enum_options,
         CAST(c.description AS BLOB) AS description`;

export interface CapabilityRow {
  key: unknown;
  type: unknown;
  enum_options: Buffer | null;
  description: Buffer | null;
}

const capabilityCheck = Compile(Capability);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function decodeText(bytes: Buffer, what: string): string {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new InvalidStoredDataError(`${what} is not UTF-8`);
  }
}

/** Stored JSON must be exactly what `JSON.stringify` writes. */
export function parseCanonical(bytes: Buffer, what: string): unknown {
  const text = decodeText(bytes, what);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InvalidStoredDataError(`${what} is not JSON`);
  }
  if (JSON.stringify(value) !== text) {
    throw new InvalidStoredDataError(`${what} is not canonical JSON`);
  }
  return value;
}

export function mapCapability(row: CapabilityRow): Capability {
  const capability = {
    key: row.key,
    type: row.type,
    enumOptions:
      row.enum_options === null ? null : parseCanonical(row.enum_options, 'enum options'),
    description: row.description === null ? null : decodeText(row.description, 'description'),
  };
  if (!capabilityCheck.Check(capability)) throw new InvalidStoredDataError('capability');
  return capability;
}

export function mapBenefit(capability: Capability, bytes: Buffer, what: string): BenefitValue {
  const value = parseCanonical(bytes, what);
  if (!isValidBenefit(capability, value)) {
    throw new InvalidStoredDataError(`${what} does not fit its capability`);
  }
  return value;
}

/** An override row's effect and value columns. */
export function mapOverride(
  capability: Capability,
  effect: unknown,
  value: Buffer | null,
): OverrideSnapshot {
  if (effect === 'revoke' && value === null) return { effect };
  if (effect === 'grant' && value !== null) {
    return { effect, value: mapBenefit(capability, value, 'override value') };
  }
  throw new InvalidStoredDataError('override');
}

export function mapRevision(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new InvalidStoredDataError(what);
  }
  return value;
}
