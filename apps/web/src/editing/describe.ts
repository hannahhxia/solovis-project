/** An entry in words, so that zero, revoked and absent cannot be confused. */
import type { CurrentValue, HistoryEntry } from '@solovis/shared';
import type { Entry } from '../api/client';
import { valueOf, type Target } from './draft';

export function describeEntry(target: Target, entry: Entry | null): string {
  if (entry === null) return target.kind === 'plan' ? 'Not granted' : 'No override (plan applies)';
  const value = valueOf(entry);
  const text = value === null ? 'Revoked' : value === true ? 'Granted' : String(value);
  return target.kind === 'plan' || value === null ? text : `Override: ${text}`;
}

/** One side of a history entry. `null` is the absence of a grant or override. */
export function describeSnapshot(
  target: Target,
  snapshot: HistoryEntry['before'],
  capabilityKey: string,
): string {
  return describeEntry(
    target,
    snapshot === null ? null : { ...snapshot, capabilityKey, revision: 0 },
  );
}

/** What an account gets without an override of its own, as the server decided it. */
export interface Inherited {
  readonly current: CurrentValue;
  readonly planName: string;
}

export type Standing = 'Granted' | 'Not granted' | 'Revoked';

/**
 * The value a card shows as current. The screen words the server's decision and
 * the entry it holds; it never decides between a plan and an override itself.
 */
export function describeCurrent(
  target: Target,
  entry: Entry | null,
  inherited: Inherited | undefined,
): { readonly text: string; readonly standing: Standing | null } {
  const inWords = (value: true | number | string) => (value === true ? 'Granted' : String(value));
  if (entry !== null) {
    const value = valueOf(entry);
    if (value === null) return { text: 'Revoked for this account', standing: 'Revoked' };
    const own = target.kind === 'account' ? ', set for this account' : '';
    return { text: `${inWords(value)}${own}`, standing: 'Granted' };
  }
  if (target.kind === 'plan') return { text: 'Not granted', standing: 'Not granted' };
  // An override the server still counted has just gone: wait for the next read.
  if (inherited === undefined || inherited.current.source === 'override') {
    return { text: 'No override', standing: null };
  }
  const { value } = inherited.current;
  return value === null
    ? { text: 'Not granted', standing: 'Not granted' }
    : { text: `${inWords(value)}, from the ${inherited.planName} plan`, standing: 'Granted' };
}
