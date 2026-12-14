// Compile-time checks that inferred types match the D14 contract. `tsc`
// (npm run typecheck) enforces these; Vitest runs the narrowing examples.
import { describe, expectTypeOf, it } from 'vitest';
import type {
  BenefitValue,
  Capability,
  ErrorResponse,
  EvaluationResponse,
  ExpectedRevision,
  GrantEntry,
  HistoryEntry,
  OverrideMutationErrorBody,
  PlanGrantMutationErrorBody,
  ReadErrorBody,
  OverrideEntry,
  OverridePutRequest,
  PlanGrantPutRequest,
  RemoveMutationResponse,
  RemoveRequest,
} from '../src/index.js';

describe('inferred types', () => {
  it('benefit values are true, a number or a string', () => {
    expectTypeOf<BenefitValue>().toEqualTypeOf<true | number | string>();
  });

  it('entries match D14', () => {
    expectTypeOf<GrantEntry>().toEqualTypeOf<{
      readonly capabilityKey: string;
      readonly value: BenefitValue;
      readonly revision: number;
    }>();
    expectTypeOf<OverrideEntry>().toEqualTypeOf<
      | {
          readonly capabilityKey: string;
          readonly effect: 'grant';
          readonly value: BenefitValue;
          readonly revision: number;
        }
      | { readonly capabilityKey: string; readonly effect: 'revoke'; readonly revision: number }
    >();
  });

  it('mutation requests keep null distinct from absent', () => {
    expectTypeOf<ExpectedRevision>().toEqualTypeOf<number | null>();
    expectTypeOf<PlanGrantPutRequest>().toEqualTypeOf<{
      readonly value: BenefitValue;
      readonly expectedRevision: number | null;
      readonly reason?: string;
    }>();
    expectTypeOf<OverridePutRequest>().toEqualTypeOf<
      | {
          readonly effect: 'grant';
          readonly value: BenefitValue;
          readonly expectedRevision: number | null;
          readonly reason?: string;
        }
      | {
          readonly effect: 'revoke';
          readonly expectedRevision: number | null;
          readonly reason?: string;
        }
    >();
    expectTypeOf<RemoveRequest>().toEqualTypeOf<{
      readonly expectedRevision: number;
      readonly reason?: string;
    }>();
    expectTypeOf<RemoveMutationResponse>().toEqualTypeOf<{
      readonly changed: true;
      readonly entry: null;
      readonly policyRevision: number;
    }>();
  });

  it('evaluation narrows on allowed and source', () => {
    const narrow = (response: EvaluationResponse) => {
      if (response.allowed) {
        expectTypeOf(response.value).toEqualTypeOf<BenefitValue>();
      } else {
        expectTypeOf(response.value).toEqualTypeOf<null>();
      }
      if (response.explanation.source === 'default') {
        expectTypeOf(response.explanation.override).toEqualTypeOf<null>();
        expectTypeOf(response.explanation.plan.grant).toEqualTypeOf<null>();
      }
      if (response.explanation.source === 'plan') {
        expectTypeOf(response.explanation.plan.grant).toEqualTypeOf<{
          readonly value: BenefitValue;
        }>();
      }
    };
    expectTypeOf(narrow).toBeFunction();
  });

  it('capability options follow the type', () => {
    const options = (capability: Capability) =>
      capability.type === 'enum' ? capability.enumOptions : capability.enumOptions;
    expectTypeOf(options).returns.toEqualTypeOf<string[] | null>();
    const enumOnly = (capability: Extract<Capability, { type: 'enum' }>) => capability.enumOptions;
    expectTypeOf(enumOnly).returns.toEqualTypeOf<string[]>();
  });

  it('history snapshots follow the subject and operation', () => {
    type PlanCreate = Extract<HistoryEntry, { subjectKind: 'plan'; operation: 'create' }>;
    expectTypeOf<PlanCreate['before']>().toEqualTypeOf<null>();
    expectTypeOf<PlanCreate['after']>().toEqualTypeOf<{ readonly value: BenefitValue }>();
    type AccountDelete = Extract<HistoryEntry, { subjectKind: 'account'; operation: 'delete' }>;
    expectTypeOf<AccountDelete['after']>().toEqualTypeOf<null>();
  });

  it('mutation errors always carry an outcome; read errors never do', () => {
    type Service = { code: 'storage_unavailable' | 'internal_error' };
    expectTypeOf<Extract<PlanGrantMutationErrorBody, Service>['details']>().toEqualTypeOf<{
      readonly outcome: 'not_committed' | 'unknown';
    }>();
    expectTypeOf<keyof Extract<ReadErrorBody, Service>['details']>().toEqualTypeOf<never>();
    type Conflict = { code: 'revision_conflict' };
    expectTypeOf<
      Extract<PlanGrantMutationErrorBody, Conflict>['details']['currentEntry']
    >().toEqualTypeOf<GrantEntry | null>();
    expectTypeOf<
      Extract<OverrideMutationErrorBody, Conflict>['details']['currentEntry']
    >().toEqualTypeOf<OverrideEntry | null>();
    expectTypeOf<
      Extract<PlanGrantMutationErrorBody, Conflict>['details']['outcome']
    >().toEqualTypeOf<'not_committed'>();
  });

  it('error codes are a closed set', () => {
    expectTypeOf<ErrorResponse['error']['code']>().toEqualTypeOf<
      | 'validation_failed'
      | 'account_not_found'
      | 'capability_not_found'
      | 'plan_not_found'
      | 'already_exists'
      | 'revision_conflict'
      | 'storage_unavailable'
      | 'internal_error'
      | 'route_not_found'
      | 'forbidden'
      | 'request_timeout'
      | 'payload_too_large'
      | 'unsupported_media_type'
    >();
  });
});
