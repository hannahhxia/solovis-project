/**
 * Pure entitlement resolution (D1, D2, D4, O07). An override decides when one
 * exists; otherwise the plan grant does; otherwise the default is deny. No I/O,
 * and no policy revision: the caller attaches the revision of its snapshot.
 */
import type {
  BenefitValue,
  Capability,
  EvaluationResponse,
  OverrideSnapshot,
  PlanId,
  PlanSnapshot,
} from '@solovis/shared';
import { isValidBenefit } from './values.js';

export interface ResolutionInput {
  readonly capability: Capability;
  /** The account's single current plan (D3). */
  readonly planId: PlanId;
  readonly planGrant: PlanSnapshot | null;
  readonly override: OverrideSnapshot | null;
}

type WithoutIdentity<T> = T extends unknown
  ? Omit<T, 'accountId' | 'capability' | 'policyRevision'>
  : never;

/** The decision and explanation parts of the evaluation response. */
export type Decision = WithoutIdentity<EvaluationResponse>;

/**
 * Stored policy that breaks a value rule. It is an internal error, never turned
 * into a denial or a grant. The message carries no policy value.
 */
export class InvalidPolicyError extends Error {
  override readonly name = 'InvalidPolicyError';

  readonly capabilityKey: string;
  readonly position: 'plan grant' | 'override';

  constructor(capabilityKey: string, position: 'plan grant' | 'override') {
    super(`Invalid ${position} for capability ${capabilityKey}`);
    this.capabilityKey = capabilityKey;
    this.position = position;
  }
}

function checked(input: ResolutionInput, value: unknown, position: 'plan grant' | 'override') {
  if (!isValidBenefit(input.capability, value)) {
    throw new InvalidPolicyError(input.capability.key, position);
  }
  return value satisfies BenefitValue;
}

export function resolve(input: ResolutionInput): Decision {
  const { capability, planId, planGrant, override } = input;
  const type = capability.type;
  // Both inputs are checked, including a plan grant that an override beats.
  // Fresh objects keep extra fields (such as revisions) out of the explanation.
  const grant =
    planGrant === null ? null : { value: checked(input, planGrant.value, 'plan grant') };

  if (override !== null) {
    const plan = { id: planId, grant };
    switch (override.effect) {
      case 'grant': {
        const value = checked(input, override.value, 'override');
        return {
          type,
          allowed: true,
          value,
          explanation: { source: 'override', plan, override: { effect: 'grant', value } },
        };
      }
      case 'revoke':
        return {
          type,
          allowed: false,
          value: null,
          explanation: { source: 'override', plan, override: { effect: 'revoke' } },
        };
      default:
        throw new InvalidPolicyError(capability.key, 'override');
    }
  }

  if (grant !== null) {
    return {
      type,
      allowed: true,
      value: grant.value,
      explanation: { source: 'plan', plan: { id: planId, grant }, override: null },
    };
  }

  return {
    type,
    allowed: false,
    value: null,
    explanation: { source: 'default', plan: { id: planId, grant: null }, override: null },
  };
}
