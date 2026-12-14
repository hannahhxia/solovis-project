/**
 * One policy edit: validate the intent, then in a single write transaction
 * check the subject, capability, revision token and value, append history and
 * change current policy (D5, D13, D16/O16–O17). HTTP maps the outcome.
 */
import {
  normalizeReason,
  type ActorId,
  type OverrideSnapshot,
  type PlanSnapshot,
  type PolicyEntry,
  type SubjectKind,
  type ValidationIssue,
} from '@solovis/shared';
import type { Database } from 'better-sqlite3';
import { isValidBenefit } from '../domain/values.js';
import { isStorageUnavailable } from '../persistence/failures.js';
import { writeTransaction, type TransactionHooks } from '../persistence/transaction.js';
import { createPolicyWrites, type Snapshot } from '../persistence/writes.js';

interface EditCommon {
  readonly capabilityKey: string;
  /** `null` asks for a conditional create; 0 is a real token. */
  readonly expectedRevision: number | null;
  readonly actor: ActorId | null;
  readonly reason: string | null;
}

/** `after` is the wanted entry, or `null` to remove it. */
export type Edit = EditCommon &
  (
    | {
        readonly subjectKind: 'plan';
        readonly subjectId: string;
        readonly after: PlanSnapshot | null;
      }
    | {
        readonly subjectKind: 'account';
        readonly subjectId: string;
        readonly after: OverrideSnapshot | null;
      }
  );

export type FailureCode = 'storage_unavailable' | 'internal_error';

export type EditOutcome =
  | {
      readonly status: 'committed';
      readonly created: boolean;
      readonly entry: PolicyEntry | null;
      readonly policyRevision: number;
    }
  | { readonly status: 'no_op'; readonly entry: PolicyEntry; readonly policyRevision: number }
  /** Nothing changed: refused, or failed and confirmed rolled back. */
  | {
      readonly status: 'rejected';
      readonly code: 'validation_failed';
      readonly issues: ValidationIssue[];
    }
  | {
      readonly status: 'rejected';
      readonly code: 'plan_not_found' | 'account_not_found' | 'capability_not_found';
    }
  | {
      readonly status: 'rejected';
      readonly code: 'already_exists' | 'revision_conflict';
      readonly currentEntry: PolicyEntry | null;
    }
  | { readonly status: 'rejected'; readonly code: FailureCode; readonly error: unknown }
  /** It may or may not have committed. */
  | { readonly status: 'unknown'; readonly code: FailureCode; readonly error: unknown };

export interface ManagementHooks extends TransactionHooks {
  readonly afterHistory?: (historyId: number) => void;
  readonly afterPolicy?: () => void;
}

export interface ManagementOptions {
  readonly db: Database;
  readonly actors: readonly ActorId[];
  readonly clock?: () => Date;
  /** Test seams only; nothing enables a fault at run time. */
  readonly hooks?: ManagementHooks;
}

/** The stored form: exactly these properties, in this order. */
function canonical(snapshot: Snapshot): Snapshot {
  if (!('effect' in snapshot)) return { value: snapshot.value };
  return snapshot.effect === 'grant'
    ? { effect: 'grant', value: snapshot.value }
    : { effect: 'revoke' };
}

/** Types do not reach run time: a wrong shape must not be read as another intent. */
function isWellShaped(edit: Edit): boolean {
  const kind: string = edit.subjectKind;
  const after: unknown = edit.after;
  if (kind !== 'plan' && kind !== 'account') return false;
  if (after === null) return true;
  if (typeof after !== 'object') return false;
  const properties = Object.keys(after).sort().join();
  if (kind === 'plan') return properties === 'value';
  const effect: unknown = 'effect' in after ? after.effect : undefined;
  return (
    (effect === 'grant' && properties === 'effect,value') ||
    (effect === 'revoke' && properties === 'effect')
  );
}

const entryOf = (capabilityKey: string, snapshot: Snapshot, revision: number): PolicyEntry => ({
  capabilityKey,
  ...snapshot,
  revision,
});

const invalid = (path: string, message: string): EditOutcome => ({
  status: 'rejected',
  code: 'validation_failed',
  issues: [{ path, message }],
});

export function createManagementService(options: ManagementOptions) {
  const { db, actors, clock = () => new Date(), hooks = {} } = options;
  const writes = createPolicyWrites(db);

  function inTransaction(
    edit: Edit,
    reason: string | null,
  ): { write: boolean; value: EditOutcome } {
    const refuse = (value: EditOutcome) => ({ write: false, value });
    const { subjectKind, subjectId, capabilityKey, expectedRevision } = edit;
    const key = { subjectKind: subjectKind satisfies SubjectKind, subjectId, capabilityKey };

    if (!writes.subjectExists(subjectKind, subjectId)) {
      const code = subjectKind === 'plan' ? 'plan_not_found' : 'account_not_found';
      return refuse({ status: 'rejected', code });
    }
    const capability = writes.capability(capabilityKey);
    if (capability === null) {
      return refuse({ status: 'rejected', code: 'capability_not_found' });
    }
    const current = writes.current(capability, key);
    const currentEntry =
      current === null ? null : entryOf(capabilityKey, current.snapshot, current.revision);
    if (expectedRevision === null && current !== null) {
      return refuse({ status: 'rejected', code: 'already_exists', currentEntry });
    }
    if (expectedRevision !== null && current?.revision !== expectedRevision) {
      return refuse({ status: 'rejected', code: 'revision_conflict', currentEntry });
    }

    const after = edit.after === null ? null : canonical(edit.after);
    if (after !== null && 'value' in after && !isValidBenefit(capability, after.value)) {
      return refuse(invalid('/body/value', `is not a valid ${capability.type} value`));
    }
    if (current !== null && JSON.stringify(current.snapshot) === JSON.stringify(after)) {
      const entry = entryOf(capabilityKey, current.snapshot, current.revision);
      return refuse({ status: 'no_op', entry, policyRevision: writes.policyRevision() });
    }

    const id = writes.appendHistory({
      ...key,
      at: clock().toISOString(),
      actor: edit.actor,
      reason,
      before: current?.snapshot ?? null,
      after,
    });
    hooks.afterHistory?.(id);
    writes.apply(key, current, after, id);
    hooks.afterPolicy?.();
    return {
      write: true,
      value: {
        status: 'committed',
        created: current === null,
        entry: after === null ? null : entryOf(capabilityKey, after, id),
        policyRevision: id,
      },
    };
  }

  return {
    edit(edit: Edit): EditOutcome {
      // Request-level rules come before any database access.
      if (!isWellShaped(edit)) return invalid('/body', 'is not a supported change');
      const { expectedRevision, actor } = edit;
      if (
        expectedRevision !== null &&
        (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      ) {
        return invalid('/body/expectedRevision', 'must be a non-negative safe integer');
      }
      if (edit.after === null && expectedRevision === null) {
        return invalid('/body/expectedRevision', 'is required to remove an entry');
      }
      if (actor !== null && !actors.includes(actor)) {
        return invalid('/headers/x-acting-as', 'is not a configured simulated actor');
      }
      let reason: string | null = null;
      if (edit.reason !== null) {
        const normalized = normalizeReason(edit.reason);
        if (!normalized.ok) return invalid('/body/reason', normalized.message);
        reason = normalized.value;
      }

      const result = writeTransaction(db, () => inTransaction(edit, reason), hooks);
      if (result.status === 'finished') return result.value;
      const code = isStorageUnavailable(result.error) ? 'storage_unavailable' : 'internal_error';
      return result.status === 'rolled_back'
        ? { status: 'rejected', code, error: result.error }
        : { status: 'unknown', code, error: result.error };
    },
  };
}
