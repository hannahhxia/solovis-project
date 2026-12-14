/**
 * Tells pages that policy changed, so that results already on screen can be
 * marked stale (O13). Also counts edits whose outcome is unknown.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export interface PolicyChanges {
  /** Rises on every confirmed change and every edit that may have changed something. */
  readonly count: number;
  /** The highest policy revision confirmed by a save here, if any. */
  readonly revision: number | null;
  /** Pass `null` when the outcome is unknown. */
  readonly announce: (revision: number | null) => void;
}

const PolicyChangesContext = createContext<PolicyChanges | null>(null);

export function PolicyChangesProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<{ count: number; revision: number | null }>({
    count: 0,
    revision: null,
  });
  const announce = useCallback((revision: number | null) => {
    setState((before) => ({
      count: before.count + 1,
      revision:
        revision === null ? before.revision : Math.max(revision, before.revision ?? revision),
    }));
  }, []);
  const value = useMemo(() => ({ ...state, announce }), [state, announce]);
  return <PolicyChangesContext value={value}>{children}</PolicyChangesContext>;
}

export function usePolicyChanges(): PolicyChanges {
  const changes = useContext(PolicyChangesContext);
  if (changes === null) throw new Error('usePolicyChanges needs a PolicyChangesProvider');
  return changes;
}
