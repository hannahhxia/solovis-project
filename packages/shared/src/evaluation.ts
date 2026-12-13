/**
 * Evaluation response and structured explanation (D1, D4, D14, O24).
 *
 * The response is a union of the four resolution paths, so a decision can only
 * pair with an explanation that could produce it:
 *
 * | source     | override         | plan.grant      | allowed | value          |
 * |------------|------------------|-----------------|---------|----------------|
 * | `override` | grant            | any             | true    | override value |
 * | `override` | revoke           | any             | false   | null           |
 * | `plan`     | null             | present         | true    | plan value     |
 * | `default`  | null             | null            | false   | null           |
 *
 * Two rules are not structural and remain for the resolver and tests: the
 * resolved value equals the winning grant's value, and it matches `type`.
 */
import { Type, type Static } from 'typebox';
import { CapabilityType } from './catalog.js';
import { OverrideGrantSnapshot, OverrideRevokeSnapshot, PlanSnapshot } from './policy.js';
import {
  AccountId,
  BenefitValue,
  CapabilityKey,
  PlanId,
  PolicyRevision,
  strictObject,
} from './primitives.js';

export const EVALUATION_SOURCES = ['plan', 'override', 'default'] as const;
export const EvaluationSource = Type.Union([
  Type.Literal('plan'),
  Type.Literal('override'),
  Type.Literal('default'),
]);
export type EvaluationSource = Static<typeof EvaluationSource>;

/** Explanation `plan` member: the account's plan and its grant for the capability, or `null`. */
export const ExplanationPlan = strictObject({
  id: PlanId,
  grant: Type.Union([PlanSnapshot, Type.Null()]),
});
export type ExplanationPlan = Static<typeof ExplanationPlan>;

const PlanWithGrant = strictObject({ id: PlanId, grant: PlanSnapshot });
const PlanWithoutGrant = strictObject({ id: PlanId, grant: Type.Null() });

const responseCommon = {
  accountId: AccountId,
  capability: CapabilityKey,
  type: CapabilityType,
  /** History-based policy revision read in the same snapshot as the inputs (D6, O24). */
  policyRevision: PolicyRevision,
};

/** An override grant decides: allowed, with the override value. */
export const OverrideGrantEvaluation = strictObject({
  ...responseCommon,
  allowed: Type.Literal(true),
  value: BenefitValue,
  explanation: strictObject({
    source: Type.Literal('override'),
    plan: ExplanationPlan,
    override: OverrideGrantSnapshot,
  }),
});
export type OverrideGrantEvaluation = Static<typeof OverrideGrantEvaluation>;

/** An override revoke decides: denied, whatever the plan grants. */
export const OverrideRevokeEvaluation = strictObject({
  ...responseCommon,
  allowed: Type.Literal(false),
  value: Type.Null(),
  explanation: strictObject({
    source: Type.Literal('override'),
    plan: ExplanationPlan,
    override: OverrideRevokeSnapshot,
  }),
});
export type OverrideRevokeEvaluation = Static<typeof OverrideRevokeEvaluation>;

/** No override; the plan grant decides: allowed, with the plan value. */
export const PlanGrantEvaluation = strictObject({
  ...responseCommon,
  allowed: Type.Literal(true),
  value: BenefitValue,
  explanation: strictObject({
    source: Type.Literal('plan'),
    plan: PlanWithGrant,
    override: Type.Null(),
  }),
});
export type PlanGrantEvaluation = Static<typeof PlanGrantEvaluation>;

/** No override and no plan grant: denied by default. */
export const DefaultDenyEvaluation = strictObject({
  ...responseCommon,
  allowed: Type.Literal(false),
  value: Type.Null(),
  explanation: strictObject({
    source: Type.Literal('default'),
    plan: PlanWithoutGrant,
    override: Type.Null(),
  }),
});
export type DefaultDenyEvaluation = Static<typeof DefaultDenyEvaluation>;

/** D14 evaluation response body for `GET /v1/accounts/{accountId}/entitlements/{capabilityKey}`. */
export const EvaluationResponse = Type.Union([
  OverrideGrantEvaluation,
  OverrideRevokeEvaluation,
  PlanGrantEvaluation,
  DefaultDenyEvaluation,
]);
export type EvaluationResponse = Static<typeof EvaluationResponse>;
export type EvaluationExplanation = EvaluationResponse['explanation'];
