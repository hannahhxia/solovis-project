/**
 * Independent reference model (M1-T02, O26): explicit seeded maps, evaluation
 * and single-entry edits. Written from D1, D2, D4, D5, D6, D13, D14 and O17,
 * never from production code.
 *
 * It models one serialized sequence of committed states. History IDs are not
 * predictable (gaps are allowed, D13), so the caller supplies the ID that a
 * change committed with.
 */
import type {
  ApplicationErrorCode,
  BenefitValue,
  Capability,
  EvaluationResponse,
  GrantEntry,
  HistoryOperation,
  OverrideEntry,
  OverrideSnapshot,
  PlanSnapshot,
  SubjectKind,
} from '@solovis/shared';
import { fitsCapability, isBenefitValue, isIdentifier, isPlainText } from './manifest.ts';
import type { SeedIdentity, SeedManifest } from './manifest.ts';

export type Entry = GrantEntry | OverrideEntry;
export type Snapshot = PlanSnapshot | OverrideSnapshot;

interface EditCommon {
  subjectId: string;
  capabilityKey: string;
  /** Simulated actor from the configured list; omitted or `null` means none. */
  actor?: string | null;
  reason?: string;
}

/** An intended edit. `expectedRevision: null` asks for a conditional create. */
export type Edit = EditCommon &
  (
    | { action: 'put'; subjectKind: 'plan'; value: BenefitValue; expectedRevision: number | null }
    | {
        action: 'put';
        subjectKind: 'account';
        effect: 'grant';
        value: BenefitValue;
        expectedRevision: number | null;
      }
    | {
        action: 'put';
        subjectKind: 'account';
        effect: 'revoke';
        value?: never;
        expectedRevision: number | null;
      }
    | { action: 'remove'; subjectKind: SubjectKind; expectedRevision: number }
  );

/** The history record a change must produce. The server timestamp is not predictable. */
export interface ExpectedHistory {
  id: number;
  actor: string | null;
  subjectKind: SubjectKind;
  subjectId: string;
  capabilityKey: string;
  operation: HistoryOperation;
  before: Snapshot | null;
  after: Snapshot | null;
  reason: string | null;
}

export type EditResult =
  | {
      ok: true;
      status: 200 | 201;
      changed: boolean;
      entry: Entry | null;
      policyRevision: number;
      /** `null` for a no-op, which writes no history. */
      history: ExpectedHistory | null;
    }
  | {
      ok: false;
      status: 400 | 404 | 409 | 500;
      code: ApplicationErrorCode;
      /** Present on conflicts only. */
      currentEntry?: Entry | null;
    };

export type EvaluationResult =
  | { ok: true; body: EvaluationResponse }
  | {
      ok: false;
      status: 400 | 404;
      code: 'validation_failed' | 'account_not_found' | 'capability_not_found';
    };

function snapshotOf(entry: Entry): Snapshot {
  if (!('effect' in entry)) return { value: entry.value };
  return entry.effect === 'grant' ? { effect: 'grant', value: entry.value } : { effect: 'revoke' };
}

function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  const effect = (s: Snapshot) => ('effect' in s ? s.effect : null);
  const value = (s: Snapshot) => ('value' in s ? s.value : null);
  return effect(a) === effect(b) && value(a) === value(b);
}

/** The stored reason: `null` when omitted, `undefined` when invalid. */
function storedReason(reason: unknown): string | null | undefined {
  if (reason === undefined) return null;
  if (typeof reason !== 'string') return undefined;
  const trimmed = reason.trim();
  return trimmed !== '' && isPlainText(trimmed, 500) ? trimmed : undefined;
}

/** Request shape rules, checked before any stored state is consulted (O17). */
function isWellShaped(edit: Edit, actors: ReadonlySet<string>): boolean {
  if (!isIdentifier(edit.subjectId) || !isIdentifier(edit.capabilityKey)) return false;
  if (edit.actor !== undefined && edit.actor !== null && !actors.has(edit.actor)) return false;
  const token: unknown = edit.expectedRevision;
  const isToken = typeof token === 'number' && Number.isSafeInteger(token) && token >= 0;
  if (!isToken && !(token === null && edit.action === 'put')) return false;
  if (edit.action === 'remove') return true;
  if (edit.subjectKind === 'account' && edit.effect === 'revoke') return !('value' in edit);
  return isBenefitValue(edit.value);
}

export class ReferenceModel {
  readonly identity: SeedIdentity;
  readonly #actors: ReadonlySet<string>;
  readonly #capabilities = new Map<string, Capability>();
  readonly #planIds = new Set<string>();
  readonly #accountPlans = new Map<string, string>();
  /** Sparse current policy: subject ID, then capability key. */
  readonly #entries = {
    plan: new Map<string, Map<string, Entry>>(),
    account: new Map<string, Map<string, Entry>>(),
  };
  #policyRevision = 0;

  /**
   * Build the initial state. Every seeded entry has revision 0 and there is no
   * history. `actors` is the configured list of simulated identities (D14,
   * O17); it is runtime configuration, so the manifest does not carry it.
   */
  constructor(manifest: SeedManifest, actors: readonly string[]) {
    this.#actors = new Set(actors);
    this.identity = { ...manifest.identity };
    for (const item of manifest.capabilities) this.#capabilities.set(item.key, item);
    for (const plan of manifest.plans) this.#planIds.add(plan.id);
    for (const [id, , planId] of manifest.accounts) this.#accountPlans.set(id, planId);
    for (const [planId, capabilityKey, value] of manifest.planGrants) {
      this.#store('plan', planId, { capabilityKey, value, revision: 0 });
    }
    for (const override of manifest.overrides) {
      const [accountId, capabilityKey] = override;
      this.#store(
        'account',
        accountId,
        override[2] === 'grant'
          ? { capabilityKey, effect: 'grant', value: override[3], revision: 0 }
          : { capabilityKey, effect: 'revoke', revision: 0 },
      );
    }
  }

  /** Highest committed history ID, 0 before any change. */
  get policyRevision(): number {
    return this.#policyRevision;
  }

  /** A copy of the current entry, or `null` when absent. */
  entry(subjectKind: SubjectKind, subjectId: string, capabilityKey: string): Entry | null {
    const found = this.#entries[subjectKind].get(subjectId)?.get(capabilityKey);
    return found === undefined ? null : { ...found };
  }

  /** The complete expected evaluation body at the current revision. */
  evaluate(accountId: string, capabilityKey: string): EvaluationResult {
    if (!isIdentifier(accountId) || !isIdentifier(capabilityKey)) {
      return { ok: false, status: 400, code: 'validation_failed' };
    }
    const capability = this.#capabilities.get(capabilityKey);
    if (capability === undefined) return { ok: false, status: 404, code: 'capability_not_found' };
    const planId = this.#accountPlans.get(accountId);
    if (planId === undefined) return { ok: false, status: 404, code: 'account_not_found' };

    const grant = this.entry('plan', planId, capabilityKey);
    const override = this.entry('account', accountId, capabilityKey);
    const common = {
      accountId,
      capability: capabilityKey,
      type: capability.type,
      policyRevision: this.#policyRevision,
    };
    const plan = { id: planId, grant: grant !== null ? { value: this.#valueOf(grant) } : null };

    if (override !== null && 'effect' in override) {
      if (override.effect === 'revoke') {
        const explanation = {
          source: 'override' as const,
          plan,
          override: { effect: 'revoke' as const },
        };
        return { ok: true, body: { ...common, allowed: false, value: null, explanation } };
      }
      const explanation = {
        source: 'override' as const,
        plan,
        override: { effect: 'grant' as const, value: override.value },
      };
      return { ok: true, body: { ...common, allowed: true, value: override.value, explanation } };
    }
    if (plan.grant !== null) {
      const explanation = {
        source: 'plan' as const,
        plan: { id: planId, grant: plan.grant },
        override: null,
      };
      return { ok: true, body: { ...common, allowed: true, value: plan.grant.value, explanation } };
    }
    const explanation = {
      source: 'default' as const,
      plan: { id: planId, grant: null },
      override: null,
    };
    return { ok: true, body: { ...common, allowed: false, value: null, explanation } };
  }

  /**
   * Apply one intended edit. `historyId` is the ID the change commits with; it
   * is used only when the edit changes policy. Rejections and no-ops leave the
   * model untouched.
   */
  apply(edit: Edit, historyId: number): EditResult {
    const reason = storedReason(edit.reason);
    if (reason === undefined || !isWellShaped(edit, this.#actors)) {
      return { ok: false, status: 400, code: 'validation_failed' };
    }

    const { subjectKind, subjectId, capabilityKey } = edit;
    const subjects = subjectKind === 'plan' ? this.#planIds : this.#accountPlans;
    if (!subjects.has(subjectId)) {
      const code = subjectKind === 'plan' ? 'plan_not_found' : 'account_not_found';
      return { ok: false, status: 404, code };
    }
    const capability = this.#capabilities.get(capabilityKey);
    if (capability === undefined) return { ok: false, status: 404, code: 'capability_not_found' };

    // The token is checked before the value, so a stale no-op still conflicts.
    const current = this.entry(subjectKind, subjectId, capabilityKey);
    if (edit.expectedRevision === null) {
      if (current !== null) {
        return { ok: false, status: 409, code: 'already_exists', currentEntry: current };
      }
    } else if (current?.revision !== edit.expectedRevision) {
      return { ok: false, status: 409, code: 'revision_conflict', currentEntry: current };
    }

    let after: Snapshot | null = null;
    if (edit.action === 'put') {
      if (edit.subjectKind === 'account' && edit.effect === 'revoke') {
        after = { effect: 'revoke' };
      } else {
        if (!fitsCapability(capability, edit.value)) {
          return { ok: false, status: 400, code: 'validation_failed' };
        }
        after =
          edit.subjectKind === 'plan'
            ? { value: edit.value }
            : { effect: 'grant', value: edit.value };
      }
    }
    const before = current === null ? null : snapshotOf(current);

    if (before !== null && after !== null && sameSnapshot(before, after)) {
      return {
        ok: true,
        status: 200,
        changed: false,
        entry: current,
        policyRevision: this.#policyRevision,
        history: null,
      };
    }

    // History IDs never wrap: an exhausted sequence refuses the change (D13).
    if (this.#policyRevision >= Number.MAX_SAFE_INTEGER) {
      return { ok: false, status: 500, code: 'internal_error' };
    }
    if (!Number.isSafeInteger(historyId) || historyId <= this.#policyRevision) {
      throw new RangeError(
        `history ID ${String(historyId)} must be a safe integer above ${String(this.#policyRevision)}`,
      );
    }

    if (after === null) {
      this.#entries[subjectKind].get(subjectId)?.delete(capabilityKey);
    } else {
      this.#store(subjectKind, subjectId, { capabilityKey, ...after, revision: historyId });
    }
    this.#policyRevision = historyId;

    const operation = before === null ? 'create' : after === null ? 'delete' : 'update';
    return {
      ok: true,
      status: operation === 'create' ? 201 : 200,
      changed: true,
      entry: this.entry(subjectKind, subjectId, capabilityKey),
      policyRevision: historyId,
      history: {
        id: historyId,
        actor: edit.actor ?? null,
        subjectKind,
        subjectId,
        capabilityKey,
        operation,
        before,
        after,
        reason,
      },
    };
  }

  #store(subjectKind: SubjectKind, subjectId: string, entry: Entry): void {
    const bySubject = this.#entries[subjectKind];
    const entries = bySubject.get(subjectId) ?? new Map<string, Entry>();
    entries.set(entry.capabilityKey, entry);
    bySubject.set(subjectId, entries);
  }

  /** The value of a plan grant entry. A revoke can never be one. */
  #valueOf(entry: Entry): BenefitValue {
    if ('value' in entry) return entry.value;
    throw new Error(`plan grant for ${entry.capabilityKey} has no value`);
  }
}
