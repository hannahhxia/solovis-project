/**
 * The evaluation read (D13, D6): one indexed statement returns the policy inputs
 * and the revision from the same committed snapshot. Nothing is cached and
 * nothing is written. Stored data that does not fit the model is an error, never
 * a denial.
 */
import { Capability, PlanId, type BenefitValue, type OverrideSnapshot } from '@solovis/shared';
import type { Database } from 'better-sqlite3';
import { Compile } from 'typebox/compile';
import type { ResolutionInput } from '../domain/resolver.js';
import { isValidBenefit } from '../domain/values.js';

export type EvaluationLookup =
  | { readonly status: 'unknown_capability' }
  | { readonly status: 'unknown_account' }
  | { readonly status: 'found'; readonly input: ResolutionInput; readonly policyRevision: number };

/** Names what is wrong, without the stored content. */
export class InvalidStoredDataError extends Error {
  override readonly name = 'InvalidStoredDataError';
}

export const EVALUATION_QUERY = `
  SELECT c.key, c.type, CAST(c.enum_options AS BLOB) AS enum_options,
         CAST(c.description AS BLOB) AS description,
         a.id AS account_id, a.plan_id, p.id AS known_plan_id,
         CAST(g.value AS BLOB) AS plan_value,
         o.effect, CAST(o.value AS BLOB) AS override_value,
         (SELECT COALESCE(MAX(id), 0) FROM policy_history) AS policy_revision
  FROM capabilities c
  LEFT JOIN accounts a ON a.id = :account
  LEFT JOIN plans p ON p.id = a.plan_id
  LEFT JOIN plan_grants g ON g.plan_id = a.plan_id AND g.capability_key = c.key
  LEFT JOIN account_overrides o ON o.account_id = a.id AND o.capability_key = c.key
  WHERE c.key = :capability`;

interface Row {
  key: unknown;
  type: unknown;
  enum_options: Buffer | null;
  description: Buffer | null;
  account_id: string | null;
  plan_id: unknown;
  known_plan_id: unknown;
  plan_value: Buffer | null;
  effect: unknown;
  override_value: Buffer | null;
  policy_revision: unknown;
}

const capabilityCheck = Compile(Capability);
const planIdCheck = Compile(PlanId);

/** Stored JSON must be exactly what `JSON.stringify` writes. */
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function decodeText(bytes: Buffer, what: string): string {
  try {
    return utf8.decode(bytes);
  } catch {
    throw new InvalidStoredDataError(`${what} is not UTF-8`);
  }
}

function parseCanonical(bytes: Buffer, what: string): unknown {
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

function mapCapability(row: Row): Capability {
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

function mapBenefit(capability: Capability, text: Buffer, what: string): BenefitValue {
  const value = parseCanonical(text, what);
  if (!isValidBenefit(capability, value)) {
    throw new InvalidStoredDataError(`${what} does not fit its capability`);
  }
  return value;
}

function mapOverride(capability: Capability, row: Row): OverrideSnapshot | null {
  const { effect, override_value: text } = row;
  if (effect === null) return null;
  if (effect === 'revoke' && text === null) return { effect };
  if (effect === 'grant' && text !== null) {
    return { effect, value: mapBenefit(capability, text, 'override value') };
  }
  throw new InvalidStoredDataError('override');
}

export function createEvaluationRepository(db: Database) {
  const statement = db.prepare<[{ account: string; capability: string }], Row>(EVALUATION_QUERY);
  return {
    read(accountId: string, capabilityKey: string): EvaluationLookup {
      const row = statement.get({ account: accountId, capability: capabilityKey });
      if (row === undefined) return { status: 'unknown_capability' };
      const capability = mapCapability(row);
      if (row.account_id === null) return { status: 'unknown_account' };

      const planId = row.plan_id;
      if (!planIdCheck.Check(planId)) throw new InvalidStoredDataError('plan ID');
      if (row.known_plan_id === null) throw new InvalidStoredDataError('plan reference');
      const policyRevision = row.policy_revision;
      if (
        typeof policyRevision !== 'number' ||
        !Number.isSafeInteger(policyRevision) ||
        policyRevision < 0
      ) {
        throw new InvalidStoredDataError('policy revision');
      }
      const planGrant =
        row.plan_value === null
          ? null
          : { value: mapBenefit(capability, row.plan_value, 'plan grant value') };
      return {
        status: 'found',
        policyRevision,
        input: { capability, planId, planGrant, override: mapOverride(capability, row) },
      };
    },
  };
}
