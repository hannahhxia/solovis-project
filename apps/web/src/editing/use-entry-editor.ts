/**
 * One entry's edit, from draft to outcome (O13, O16). The draft keeps the
 * revision it started from until the person explicitly takes a newer one, and
 * nothing is ever sent again without them asking.
 */
import { HistoryListResponse, paths, type Capability, type HistoryEntry } from '@solovis/shared';
import { useRef, useState } from 'react';
import { read, send, type EditResult, type Entry } from '../api/client';
import { useIdentity } from '../identity';
import { usePolicyChanges } from '../policy-changes';
import { buildEdit, draftFrom, type Draft, type Target } from './draft';

/** Reads the parent again. `entry` is this capability's current entry, if any. */
export type Refresh = () => Promise<{ ok: true; entry: Entry | null } | { ok: false }>;

/** What the server held after an edit whose outcome is unknown. */
export type Latest =
  | { readonly status: 'checking' }
  | { readonly status: 'failed' }
  | {
      readonly status: 'read';
      readonly entry: Entry | null;
      /** Recent changes to this capability; `null` if history could not be read. */
      readonly changes: readonly HistoryEntry[] | null;
    };

export type Phase =
  | { readonly name: 'viewing' }
  | { readonly name: 'editing'; readonly draft: Draft; readonly problem: string | null }
  | { readonly name: 'saving'; readonly draft: Draft }
  /** `entry` is what the server confirmed, shown until a fresh read replaces it. */
  | {
      readonly name: 'saved';
      readonly save: number;
      readonly changed: boolean;
      readonly entry: Entry | null;
      readonly refresh: 'pending' | 'done' | 'failed';
    }
  | { readonly name: 'conflict'; readonly draft: Draft; readonly current: Entry | null }
  | { readonly name: 'unknown'; readonly draft: Draft; readonly latest: Latest };

const HISTORY_LOOKBACK = 20;

async function recentChanges(target: Target, capabilityKey: string) {
  const query = new URLSearchParams({
    subjectKind: target.kind,
    subjectId: target.id,
    limit: String(HISTORY_LOOKBACK),
  });
  const result = await read(`${paths.history()}?${query.toString()}`, HistoryListResponse);
  return result.ok
    ? result.data.items.filter((item) => item.capabilityKey === capabilityKey).slice(0, 3)
    : null;
}

const REFUSALS: Partial<Record<Extract<EditResult, { kind: 'rejected' }>['code'], string>> = {
  account_not_found: 'This account no longer exists.',
  plan_not_found: 'This plan no longer exists.',
  capability_not_found: 'This capability no longer exists.',
  storage_unavailable: 'Storage was unavailable.',
  internal_error: 'The server failed.',
};

function refusal(result: Extract<EditResult, { kind: 'rejected' }>): string {
  const why =
    result.issues.length > 0
      ? result.issues.map((issue) => `${issue.path} ${issue.message}`).join('; ')
      : (REFUSALS[result.code] ?? `The request was refused (${result.code}).`);
  return `Not saved. ${why}`;
}

export function useEntryEditor(
  capability: Capability,
  target: Target,
  entry: Entry | null,
  refresh: Refresh,
) {
  const { actor } = useIdentity();
  const { announce } = usePolicyChanges();
  const [phase, setPhase] = useState<Phase>({ name: 'viewing' });
  // State updates are not immediate, so a second click is stopped here.
  const sending = useRef(false);
  const saves = useRef(0);

  const shown = phase.name === 'saved' && phase.refresh !== 'done' ? phase.entry : entry;

  async function refreshSaved(save: number) {
    const result = await refresh();
    setPhase((now) =>
      now.name === 'saved' && now.save === save
        ? { ...now, refresh: result.ok ? 'done' : 'failed' }
        : now,
    );
  }

  async function reconcile(draft: Draft) {
    setPhase({ name: 'unknown', draft, latest: { status: 'checking' } });
    const [current, changes] = await Promise.all([
      refresh(),
      recentChanges(target, capability.key),
    ]);
    const latest: Latest = current.ok
      ? { status: 'read', entry: current.entry, changes }
      : { status: 'failed' };
    setPhase({ name: 'unknown', draft, latest });
  }

  async function save() {
    if (sending.current || phase.name !== 'editing') return;
    const { draft } = phase;
    const built = buildEdit(capability, target, draft, actor);
    if (!built.ok) {
      setPhase({ name: 'editing', draft, problem: built.message });
      return;
    }
    sending.current = true;
    setPhase({ name: 'saving', draft });
    const result = await send(built.edit);
    sending.current = false;

    switch (result.kind) {
      case 'saved': {
        if (result.changed) announce(result.policyRevision);
        const number = ++saves.current;
        setPhase({
          name: 'saved',
          save: number,
          changed: result.changed,
          entry: result.entry,
          refresh: 'pending',
        });
        await refreshSaved(number);
        break;
      }
      case 'conflict':
        // Someone else changed policy.
        announce(null);
        setPhase({ name: 'conflict', draft, current: result.current });
        await refresh();
        break;
      case 'rejected':
        setPhase({ name: 'editing', draft, problem: refusal(result) });
        break;
      case 'unknown':
        announce(null);
        await reconcile(draft);
        break;
    }
  }

  return {
    phase,
    /** The entry to display. */
    shown,
    start: (action?: 'remove') => {
      if (phase.name !== 'viewing' && phase.name !== 'saved') return;
      setPhase({ name: 'editing', draft: draftFrom(shown, action), problem: null });
    },
    change: (part: Partial<Pick<Draft, 'action' | 'text' | 'reason'>>) => {
      setPhase((now) =>
        now.name === 'editing'
          ? { name: 'editing', draft: { ...now.draft, ...part }, problem: null }
          : now,
      );
    },
    save,
    cancel: () => {
      if (phase.name !== 'saving') setPhase({ name: 'viewing' });
    },
    /** A new intent on top of the newer state the person has now been shown. */
    takeRevision: (current: Entry | null) => {
      if (phase.name !== 'conflict' && phase.name !== 'unknown') return;
      setPhase({
        name: 'editing',
        draft: { ...phase.draft, revision: current?.revision ?? null },
        problem: null,
      });
    },
    checkAgain: async () => {
      if (phase.name === 'unknown') await reconcile(phase.draft);
    },
    refreshAgain: async () => {
      if (phase.name !== 'saved') return;
      setPhase({ ...phase, refresh: 'pending' });
      await refreshSaved(phase.save);
    },
  };
}

export type EntryEditorState = ReturnType<typeof useEntryEditor>;
