/**
 * Current policy entries, policy snapshots and history entries (D1, D2, D13, D14, O09).
 */
import { Type, type Static } from 'typebox';
import {
  AccountId,
  ActorId,
  BenefitValue,
  CapabilityKey,
  HistoryId,
  NONBLANK_NO_NUL_PATTERN,
  PlanId,
  REASON_MAX_CODE_POINTS,
  Revision,
  UtcTimestamp,
  strictObject,
} from './primitives.js';

export const OVERRIDE_EFFECTS = ['grant', 'revoke'] as const;
export const OverrideEffect = Type.Union([Type.Literal('grant'), Type.Literal('revoke')]);
export type OverrideEffect = Static<typeof OverrideEffect>;

// ---------------------------------------------------------------------------
// Policy snapshots: the policy content of an entry, with no revision or metadata.
// Used in history `before`/`after` and in the evaluation explanation.
// ---------------------------------------------------------------------------

/** Plan grant snapshot `{value}`. */
export const PlanSnapshot = strictObject({ value: BenefitValue });
export type PlanSnapshot = Static<typeof PlanSnapshot>;

/** Override grant snapshot `{effect: "grant", value}`. */
export const OverrideGrantSnapshot = strictObject({
  effect: Type.Literal('grant'),
  value: BenefitValue,
});
export type OverrideGrantSnapshot = Static<typeof OverrideGrantSnapshot>;

/** Override revoke snapshot `{effect: "revoke"}`. A revoke never has a value, not even `null`. */
export const OverrideRevokeSnapshot = strictObject({ effect: Type.Literal('revoke') });
export type OverrideRevokeSnapshot = Static<typeof OverrideRevokeSnapshot>;

export const OverrideSnapshot = Type.Union([OverrideGrantSnapshot, OverrideRevokeSnapshot]);
export type OverrideSnapshot = Static<typeof OverrideSnapshot>;

// ---------------------------------------------------------------------------
// Current entries (D14 GrantEntry / OverrideEntry).
// ---------------------------------------------------------------------------

/** D14 `GrantEntry`: one plan grant with its revision token. */
export const GrantEntry = strictObject({
  capabilityKey: CapabilityKey,
  value: BenefitValue,
  revision: Revision,
});
export type GrantEntry = Static<typeof GrantEntry>;

export const OverrideGrantEntry = strictObject({
  capabilityKey: CapabilityKey,
  effect: Type.Literal('grant'),
  value: BenefitValue,
  revision: Revision,
});
export type OverrideGrantEntry = Static<typeof OverrideGrantEntry>;

export const OverrideRevokeEntry = strictObject({
  capabilityKey: CapabilityKey,
  effect: Type.Literal('revoke'),
  revision: Revision,
});
export type OverrideRevokeEntry = Static<typeof OverrideRevokeEntry>;

/** D14 `OverrideEntry`, discriminated by `effect`. */
export const OverrideEntry = Type.Union([OverrideGrantEntry, OverrideRevokeEntry]);
export type OverrideEntry = Static<typeof OverrideEntry>;

/** Either kind of current entry, as carried by conflict details. */
export const PolicyEntry = Type.Union([GrantEntry, OverrideGrantEntry, OverrideRevokeEntry]);
export type PolicyEntry = Static<typeof PolicyEntry>;

// ---------------------------------------------------------------------------
// History (D13 O09, D14 HistoryEntry).
// ---------------------------------------------------------------------------

export const SUBJECT_KINDS = ['plan', 'account'] as const;
export const SubjectKind = Type.Union([Type.Literal('plan'), Type.Literal('account')]);
export type SubjectKind = Static<typeof SubjectKind>;

export const HISTORY_OPERATIONS = ['create', 'update', 'delete'] as const;
export const HistoryOperation = Type.Union([
  Type.Literal('create'),
  Type.Literal('update'),
  Type.Literal('delete'),
]);
export type HistoryOperation = Static<typeof HistoryOperation>;

/** A stored reason: already trimmed, 1 to 500 code points, no NUL. */
export const StoredReason = Type.String({
  minLength: 1,
  maxLength: REASON_MAX_CODE_POINTS,
  pattern: NONBLANK_NO_NUL_PATTERN,
});
export type StoredReason = Static<typeof StoredReason>;

const historyCommon = {
  id: HistoryId,
  at: UtcTimestamp,
  /** Simulated, unauthenticated actor, or `null` when none was given. */
  actor: Type.Union([ActorId, Type.Null()]),
  capabilityKey: CapabilityKey,
  reason: Type.Union([StoredReason, Type.Null()]),
};

const planHistory = { ...historyCommon, subjectKind: Type.Literal('plan'), subjectId: PlanId };
const accountHistory = {
  ...historyCommon,
  subjectKind: Type.Literal('account'),
  subjectId: AccountId,
};

export const PlanHistoryEntry = Type.Union([
  strictObject({
    ...planHistory,
    operation: Type.Literal('create'),
    before: Type.Null(),
    after: PlanSnapshot,
  }),
  strictObject({
    ...planHistory,
    operation: Type.Literal('update'),
    before: PlanSnapshot,
    after: PlanSnapshot,
  }),
  strictObject({
    ...planHistory,
    operation: Type.Literal('delete'),
    before: PlanSnapshot,
    after: Type.Null(),
  }),
]);
export type PlanHistoryEntry = Static<typeof PlanHistoryEntry>;

export const AccountHistoryEntry = Type.Union([
  strictObject({
    ...accountHistory,
    operation: Type.Literal('create'),
    before: Type.Null(),
    after: OverrideSnapshot,
  }),
  strictObject({
    ...accountHistory,
    operation: Type.Literal('update'),
    before: OverrideSnapshot,
    after: OverrideSnapshot,
  }),
  strictObject({
    ...accountHistory,
    operation: Type.Literal('delete'),
    before: OverrideSnapshot,
    after: Type.Null(),
  }),
]);
export type AccountHistoryEntry = Static<typeof AccountHistoryEntry>;

/**
 * D14 `HistoryEntry`. `before`/`after` presence follows the operation: create
 * has no `before`, delete has no `after`, update has both (D13).
 */
export const HistoryEntry = Type.Union([PlanHistoryEntry, AccountHistoryEntry]);
export type HistoryEntry = Static<typeof HistoryEntry>;
