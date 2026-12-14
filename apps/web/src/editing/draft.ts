/** What a person has typed, and the request it turns into (O07, O13). */
import {
  normalizeReason,
  parseCanonicalSafeInteger,
  paths,
  type BenefitValue,
  type Capability,
} from '@solovis/shared';
import type { Edit, Entry } from '../api/client';

export type Target =
  | { readonly kind: 'plan'; readonly id: string }
  | { readonly kind: 'account'; readonly id: string };

export interface Draft {
  /** `remove` deletes the entry; `revoke` is an override that denies. */
  readonly action: 'grant' | 'revoke' | 'remove';
  /** The integer as typed, or the chosen enum option. */
  readonly text: string;
  readonly reason: string;
  /** The entry's revision when editing began; `null` when there was none. */
  readonly revision: number | null;
}

const effectOf = (entry: Entry) => ('effect' in entry ? entry.effect : 'grant');
export const valueOf = (entry: Entry): BenefitValue | null =>
  'value' in entry ? entry.value : null;

export function draftFrom(entry: Entry | null, action?: 'remove'): Draft {
  const value = entry === null ? null : valueOf(entry);
  return {
    action: action ?? (entry === null ? 'grant' : effectOf(entry)),
    text: typeof value === 'number' || typeof value === 'string' ? String(value) : '',
    reason: '',
    revision: entry?.revision ?? null,
  };
}

export type Built =
  { readonly ok: true; readonly edit: Edit } | { readonly ok: false; readonly message: string };

type Value = { ok: true; value: BenefitValue } | { ok: false; message: string };

function parseValue(capability: Capability, text: string): Value {
  if (capability.type === 'boolean') return { ok: true, value: true };
  if (capability.type === 'enum') {
    return capability.enumOptions.includes(text)
      ? { ok: true, value: text }
      : { ok: false, message: 'Choose one of the options.' };
  }
  const value = parseCanonicalSafeInteger(text);
  return value === undefined
    ? {
        ok: false,
        message: `Enter a whole number from 0 to ${String(Number.MAX_SAFE_INTEGER)}, digits only.`,
      }
    : { ok: true, value };
}

export function buildEdit(
  capability: Capability,
  target: Target,
  draft: Draft,
  actor: string | null,
): Built {
  let reason: string | undefined;
  if (draft.reason.trim() !== '') {
    const normalized = normalizeReason(draft.reason);
    if (!normalized.ok) return { ok: false, message: `Reason ${normalized.message}.` };
    reason = normalized.value;
  }
  const common = { subject: target.kind, capabilityKey: capability.key, actor };
  const why = reason === undefined ? {} : { reason };
  if (draft.action === 'remove') {
    if (draft.revision === null) return { ok: false, message: 'There is nothing to remove.' };
    const url =
      target.kind === 'plan'
        ? paths.planGrantRemove(target.id, capability.key)
        : paths.overrideRemove(target.id, capability.key);
    const body = { expectedRevision: draft.revision, ...why };
    return { ok: true, edit: { ...common, method: 'POST', url, body } };
  }
  const url =
    target.kind === 'plan'
      ? paths.planGrant(target.id, capability.key)
      : paths.override(target.id, capability.key);
  const rest = { expectedRevision: draft.revision, ...why };
  if (draft.action === 'revoke') {
    if (target.kind === 'plan') return { ok: false, message: 'A plan grant cannot revoke.' };
    return {
      ok: true,
      edit: { ...common, method: 'PUT', url, body: { effect: 'revoke', ...rest } },
    };
  }
  const value = parseValue(capability, draft.text);
  if (!value.ok) return value;
  const effect = target.kind === 'account' ? { effect: 'grant' } : {};
  const body = { ...effect, value: value.value, ...rest };
  return { ok: true, edit: { ...common, method: 'PUT', url, body } };
}
