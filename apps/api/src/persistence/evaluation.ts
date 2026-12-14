/**
 * The evaluation read (D13, D6): one indexed statement returns the policy inputs
 * and the revision from the same committed snapshot. Nothing is cached and
 * nothing is written. Stored data that does not fit the model is an error, never
 * a denial.
 */
import { PlanId } from '@solovis/shared';
import type { Database } from 'better-sqlite3';
import { Compile } from 'typebox/compile';
import type { ResolutionInput } from '../domain/resolver.js';
import { assertConnectionUsable } from './failures.js';
import {
  CAPABILITY_COLUMNS,
  InvalidStoredDataError,
  mapBenefit,
  mapCapability,
  mapOverride,
  mapRevision,
  type CapabilityRow,
} from './rows.js';

export { InvalidStoredDataError };

export type EvaluationLookup =
  | { readonly status: 'unknown_capability' }
  | { readonly status: 'unknown_account' }
  | { readonly status: 'found'; readonly input: ResolutionInput; readonly policyRevision: number };

export const EVALUATION_QUERY = `
  SELECT ${CAPABILITY_COLUMNS},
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

interface Row extends CapabilityRow {
  account_id: string | null;
  plan_id: unknown;
  known_plan_id: unknown;
  plan_value: Buffer | null;
  effect: unknown;
  override_value: Buffer | null;
  policy_revision: unknown;
}

const planIdCheck = Compile(PlanId);

export function createEvaluationRepository(db: Database) {
  const statement = db.prepare<[{ account: string; capability: string }], Row>(EVALUATION_QUERY);
  return {
    read(accountId: string, capabilityKey: string): EvaluationLookup {
      assertConnectionUsable(db);
      const row = statement.get({ account: accountId, capability: capabilityKey });
      if (row === undefined) return { status: 'unknown_capability' };
      const capability = mapCapability(row);
      if (row.account_id === null) return { status: 'unknown_account' };

      const planId = row.plan_id;
      if (!planIdCheck.Check(planId)) throw new InvalidStoredDataError('plan ID');
      if (row.known_plan_id === null) throw new InvalidStoredDataError('plan reference');
      const policyRevision = mapRevision(row.policy_revision, 'policy revision');
      const planGrant =
        row.plan_value === null
          ? null
          : { value: mapBenefit(capability, row.plan_value, 'plan grant value') };
      return {
        status: 'found',
        policyRevision,
        input: {
          capability,
          planId,
          planGrant,
          override:
            row.effect === null ? null : mapOverride(capability, row.effect, row.override_value),
        },
      };
    },
  };
}
