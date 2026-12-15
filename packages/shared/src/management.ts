/**
 * Management reads, mutation requests and mutation responses (D5, D14, O08–O11, O16, O17).
 */
import { Type, type Static } from 'typebox';
import { AccountSummary, Capability, NullableDescription, PlanSummary } from './catalog.js';
import { GrantEntry, HistoryEntry, OverrideEntry } from './policy.js';
import {
  AccountId,
  ActorId,
  BenefitValue,
  HistoryId,
  Name,
  NonNegativeSafeInteger,
  PlanId,
  PolicyRevision,
  Reason,
  Revision,
  strictObject,
  CapabilityKey,
} from './primitives.js';

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** `GET /v1/capabilities`: sorted by key. */
export const CapabilityListResponse = strictObject({ items: Type.Array(Capability) });
export type CapabilityListResponse = Static<typeof CapabilityListResponse>;

/** `GET /v1/plans`: sorted by ID. */
export const PlanListResponse = strictObject({ items: Type.Array(PlanSummary) });
export type PlanListResponse = Static<typeof PlanListResponse>;

/** `GET /v1/plans/{planId}`: grants sorted by capability key. */
export const PlanDetailResponse = strictObject({
  id: PlanId,
  name: Name,
  description: NullableDescription,
  grants: Type.Array(GrantEntry),
});
export type PlanDetailResponse = Static<typeof PlanDetailResponse>;

/** `GET /v1/accounts`: ordered by name (ASCII case-insensitive) then ID; `nextOffset` only when more exist. */
export const AccountListResponse = strictObject({
  items: Type.Array(AccountSummary),
  nextOffset: Type.Union([NonNegativeSafeInteger, Type.Null()]),
  /** Accounts that match, over all pages. */
  total: NonNegativeSafeInteger,
});
export type AccountListResponse = Static<typeof AccountListResponse>;

/**
 * What one account gets for one capability now: the evaluation decision without
 * its explanation, so that administration screens need not work it out (D14).
 */
export const CurrentValue = strictObject({
  capabilityKey: CapabilityKey,
  source: Type.Union([Type.Literal('plan'), Type.Literal('override'), Type.Literal('default')]),
  allowed: Type.Boolean(),
  value: Type.Union([BenefitValue, Type.Null()]),
});
export type CurrentValue = Static<typeof CurrentValue>;

/**
 * `GET /v1/accounts/{accountId}`: overrides and current values, each sorted by
 * capability key and read from one committed state.
 */
export const AccountDetailResponse = strictObject({
  id: AccountId,
  name: Name,
  planId: PlanId,
  overrides: Type.Array(OverrideEntry),
  current: Type.Array(CurrentValue),
});
export type AccountDetailResponse = Static<typeof AccountDetailResponse>;

/** `GET /v1/history`: newest first by ID; `nextBefore` is the last returned ID only when more exist. */
export const HistoryListResponse = strictObject({
  items: Type.Array(HistoryEntry),
  nextBefore: Type.Union([HistoryId, Type.Null()]),
});
export type HistoryListResponse = Static<typeof HistoryListResponse>;

/** `GET /v1/actors`: fixed simulated identities in stable order. */
export const ActorListResponse = strictObject({ items: Type.Array(ActorId) });
export type ActorListResponse = Static<typeof ActorListResponse>;

// ---------------------------------------------------------------------------
// Mutation requests
//
// `expectedRevision` is required: `null` asks for a conditional create; a
// number is the current entry's token, and 0 is a valid seeded token.
// `reason` is optional; when present it must also pass `normalizeReason`.
// ---------------------------------------------------------------------------

/** Create-or-existing-entry token for PUT requests. */
export const ExpectedRevision = Type.Union([Revision, Type.Null()]);
export type ExpectedRevision = Static<typeof ExpectedRevision>;

/** `PUT /v1/plans/{planId}/grants/{capabilityKey}`. */
export const PlanGrantPutRequest = strictObject({
  value: BenefitValue,
  expectedRevision: ExpectedRevision,
  reason: Type.Optional(Reason),
});
export type PlanGrantPutRequest = Static<typeof PlanGrantPutRequest>;

export const OverrideGrantPutRequest = strictObject({
  effect: Type.Literal('grant'),
  value: BenefitValue,
  expectedRevision: ExpectedRevision,
  reason: Type.Optional(Reason),
});
export type OverrideGrantPutRequest = Static<typeof OverrideGrantPutRequest>;

/** A revoke forbids `value`, including `value: null`. */
export const OverrideRevokePutRequest = strictObject({
  effect: Type.Literal('revoke'),
  expectedRevision: ExpectedRevision,
  reason: Type.Optional(Reason),
});
export type OverrideRevokePutRequest = Static<typeof OverrideRevokePutRequest>;

/** `PUT /v1/accounts/{accountId}/overrides/{capabilityKey}`. */
export const OverridePutRequest = Type.Union([OverrideGrantPutRequest, OverrideRevokePutRequest]);
export type OverridePutRequest = Static<typeof OverridePutRequest>;

/** `POST .../remove` for a plan grant or an override. The token is required and never `null`. */
export const RemoveRequest = strictObject({
  expectedRevision: Revision,
  reason: Type.Optional(Reason),
});
export type RemoveRequest = Static<typeof RemoveRequest>;

// ---------------------------------------------------------------------------
// Mutation responses: common `{changed, entry, policyRevision}` with a
// route-specific entry type. 201 on create, 200 on update, no-op and remove.
// A no-op returns the unchanged entry with `changed: false`.
// ---------------------------------------------------------------------------

/** Plan grant PUT response. */
export const PlanGrantMutationResponse = strictObject({
  changed: Type.Boolean(),
  entry: GrantEntry,
  policyRevision: PolicyRevision,
});
export type PlanGrantMutationResponse = Static<typeof PlanGrantMutationResponse>;

/** Override PUT response. */
export const OverrideMutationResponse = strictObject({
  changed: Type.Boolean(),
  entry: OverrideEntry,
  policyRevision: PolicyRevision,
});
export type OverrideMutationResponse = Static<typeof OverrideMutationResponse>;

/** Remove response for a plan grant or an override: always a real change, entry `null`. */
export const RemoveMutationResponse = strictObject({
  changed: Type.Literal(true),
  entry: Type.Null(),
  policyRevision: PolicyRevision,
});
export type RemoveMutationResponse = Static<typeof RemoveMutationResponse>;
