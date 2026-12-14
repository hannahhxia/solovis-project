// Response serialization through fast-json-stringify, the serializer Fastify
// uses for route response schemas (O03: serialization is a contract and
// exposure boundary). Replaces the M0-T05 scratch probe so the finding is
// reproducible. M2 still verifies real route responses.
import fastJson from 'fast-json-stringify';
import type { TSchema } from 'typebox';
import { describe, expect, it } from 'vitest';
import {
  EvaluationResponse,
  OverrideMutationErrorResponse,
  PlanGrantMutationResponse,
} from '../src/index.js';
import { D14_EVALUATION_EXAMPLE } from './fixtures.js';

/** fast-json-stringify's typings return `any` for these schemas; pin the real signature. */
function serializer(schema: TSchema): (value: unknown) => string {
  return fastJson(schema) as (value: unknown) => string;
}

const base = {
  accountId: 'acct_000123',
  capability: 'portfolios.max',
  type: 'integer',
  policyRevision: 0,
};

const EVALUATIONS = {
  'override grant (D14 example)': D14_EVALUATION_EXAMPLE,
  'override revoke': {
    ...base,
    allowed: false,
    value: null,
    explanation: {
      source: 'override',
      plan: { id: 'pro', grant: null },
      override: { effect: 'revoke' },
    },
  },
  'plan grant of zero': {
    ...base,
    allowed: true,
    value: 0,
    explanation: { source: 'plan', plan: { id: 'pro', grant: { value: 0 } }, override: null },
  },
  'default deny': {
    ...base,
    allowed: false,
    value: null,
    explanation: { source: 'default', plan: { id: 'pro', grant: null }, override: null },
  },
};

describe('EvaluationResponse serialization', () => {
  const stringify = serializer(EvaluationResponse);

  it.each(Object.entries(EVALUATIONS))('%s round-trips exactly', (_, response) => {
    expect(JSON.parse(stringify(response))).toEqual(response);
  });

  it('refuses a response carrying extra fields instead of emitting them', () => {
    const leaky = {
      ...EVALUATIONS['default deny'],
      reason: 'SECRET-REASON',
      explanation: { ...EVALUATIONS['default deny'].explanation, actor: 'alice' },
    };
    let output = '';
    expect(() => {
      output = stringify(leaky);
    }).toThrow();
    expect(output).not.toContain('SECRET-REASON');
  });

  it('refuses an impossible decision', () => {
    expect(() => stringify({ ...EVALUATIONS['default deny'], allowed: true })).toThrow();
    expect(() => stringify({ ...EVALUATIONS['plan grant of zero'], value: null })).toThrow();
  });
});

describe('mutation response serialization', () => {
  it('keeps a zero value and the no-op flag', () => {
    const noOp = {
      changed: false,
      entry: { capabilityKey: 'a', value: 0, revision: 0 },
      policyRevision: 7,
    };
    expect(JSON.parse(serializer(PlanGrantMutationResponse)(noOp))).toEqual(noOp);
  });

  it('keeps the outcome and a null current entry on a conflict', () => {
    const conflict = {
      error: {
        code: 'revision_conflict',
        message: 'Entry changed',
        details: { currentEntry: null, outcome: 'not_committed' },
      },
    };
    expect(JSON.parse(serializer(OverrideMutationErrorResponse)(conflict))).toEqual(conflict);
  });
});
