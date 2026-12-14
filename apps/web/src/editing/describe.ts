/** An entry in words, so that zero, revoked and absent cannot be confused. */
import type { HistoryEntry } from '@solovis/shared';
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
