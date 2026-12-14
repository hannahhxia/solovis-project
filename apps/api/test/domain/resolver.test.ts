/** The pure resolver: precedence between plan, override and default for each type, boundaries, and refusal of invalid stored policy (R1, R4, R5, D4). */
import {
  EvaluationResponse,
  type BenefitValue,
  type Capability,
  type OverrideSnapshot,
} from '@solovis/shared';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';
import { InvalidPolicyError, resolve, type ResolutionInput } from '../../src/domain/resolver.js';
import { isValidBenefit } from '../../src/domain/values.js';

const MAX = 9007199254740991;

const boolean: Capability = {
  key: 'reports.export',
  type: 'boolean',
  enumOptions: null,
  description: null,
};
const integer: Capability = {
  key: 'portfolios.max',
  type: 'integer',
  enumOptions: null,
  description: null,
};
const tier: Capability = {
  key: 'support.tier',
  type: 'enum',
  enumOptions: ['gold', 'silver', 'bronze'],
  description: null,
};

/** capability, plan value, override value: distinct values where the type allows. */
const TYPES: [Capability, BenefitValue, BenefitValue][] = [
  [boolean, true, true],
  [integer, 10, 0],
  [tier, 'bronze', 'gold'],
];

function input(
  capability: Capability,
  planValue: BenefitValue | null,
  override: OverrideSnapshot | null,
): ResolutionInput {
  return {
    capability,
    planId: 'pro',
    planGrant: planValue === null ? null : { value: planValue },
    override,
  };
}

/** The decision completed as a service would, checked against the wire schema. */
function respond(resolution: ResolutionInput) {
  const response = {
    accountId: 'acct_000001',
    capability: resolution.capability.key,
    policyRevision: 0,
    ...resolve(resolution),
  };
  expect(Value.Check(EvaluationResponse, response)).toBe(true);
  return response;
}

describe.each(TYPES)('resolve: $type capability', (capability, planValue, overrideValue) => {
  const type = capability.type;

  describe.each([
    ['with a plan grant', planValue],
    ['without a plan grant', null],
  ])('%s', (_, granted) => {
    const grant = granted === null ? null : { value: granted };

    it('lets an override grant win and keeps the plan grant in the explanation', () => {
      const override = { effect: 'grant', value: overrideValue } as const;
      expect(resolve(input(capability, granted, override))).toStrictEqual({
        type,
        allowed: true,
        value: overrideValue,
        explanation: { source: 'override', plan: { id: 'pro', grant }, override },
      });
      respond(input(capability, granted, override));
    });

    it('lets an override revoke win', () => {
      const override = { effect: 'revoke' } as const;
      expect(resolve(input(capability, granted, override))).toStrictEqual({
        type,
        allowed: false,
        value: null,
        explanation: { source: 'override', plan: { id: 'pro', grant }, override },
      });
      respond(input(capability, granted, override));
    });

    it('inherits the plan, or denies by default, without an override', () => {
      expect(resolve(input(capability, granted, null))).toStrictEqual({
        type,
        allowed: granted !== null,
        value: granted,
        explanation: {
          source: granted === null ? 'default' : 'plan',
          plan: { id: 'pro', grant },
          override: null,
        },
      });
      respond(input(capability, granted, null));
    });
  });
});

describe('resolve: boundaries', () => {
  it.each([0, 1, MAX])('allows the integer grant %s', (value) => {
    expect(respond(input(integer, value, null))).toMatchObject({ allowed: true, value });
  });

  it('keeps a redundant override as the source', () => {
    const decision = resolve(input(integer, 10, { effect: 'grant', value: 10 }));
    expect(decision.explanation.source).toBe('override');
  });

  it('is deterministic, leaves its input alone and copies only policy content', () => {
    const resolution = {
      ...input(integer, 10, null),
      planGrant: { value: 10, revision: 4 },
      override: { effect: 'grant', value: 2, revision: 9 },
    } as const;
    const before = JSON.stringify(resolution);
    expect(resolve(resolution)).toStrictEqual(resolve(resolution));
    expect(JSON.stringify(resolution)).toBe(before);
    expect(respond(resolution).explanation).toStrictEqual({
      source: 'override',
      plan: { id: 'pro', grant: { value: 10 } },
      override: { effect: 'grant', value: 2 },
    });
  });

  it('copies a revoke without the stored entry fields', () => {
    const override = { effect: 'revoke', revision: 9 } as const;
    expect(respond({ ...input(integer, 10, null), override }).explanation.override).toStrictEqual({
      effect: 'revoke',
    });
  });

  it('checks a plan grant that an override grant beats', () => {
    const resolution = input(integer, -1, { effect: 'grant', value: 1 });
    expect(() => resolve(resolution)).toThrow(InvalidPolicyError);
  });
});

const INVALID: [string, Capability, unknown][] = [
  ['boolean false', boolean, false],
  ['boolean 1', boolean, 1],
  ['integer -1', integer, -1],
  ['integer -0', integer, -0],
  ['integer 1.5', integer, 1.5],
  ['integer above the safe range', integer, MAX + 1],
  ['integer NaN', integer, Number.NaN],
  ['numeric string', integer, '5'],
  ['integer true', integer, true],
  ['unknown enum option', tier, 'platinum'],
  ['enum option in another case', tier, 'Gold'],
  ['enum number', tier, 1],
  ['null', tier, null],
];

describe('invalid stored policy', () => {
  it.each(INVALID)('rejects %s as a value', (_, capability, value) => {
    expect(isValidBenefit(capability, value)).toBe(false);
  });

  it.each(INVALID)('fails closed on %s, in either position', (_, capability, value) => {
    const bad = value as BenefitValue;
    const asPlanGrant: ResolutionInput = {
      ...input(capability, null, null),
      planGrant: { value: bad },
    };
    const beaten: ResolutionInput = { ...asPlanGrant, override: { effect: 'revoke' } };
    const asOverride = input(capability, null, { effect: 'grant', value: bad });
    for (const resolution of [asPlanGrant, beaten, asOverride]) {
      expect(() => resolve(resolution)).toThrow(InvalidPolicyError);
    }
  });

  it('fails closed on an unknown override effect', () => {
    const override = { effect: 'suspend' } as unknown as OverrideSnapshot;
    expect(() => resolve(input(boolean, true, override))).toThrow(InvalidPolicyError);
  });
});
