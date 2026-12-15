/**
 * The committed changes to one plan or account, newest first (M4-T06, O11).
 * It is a list as it was when read: it reads again from the newest entry after
 * a change made here, and older pages are fetched only when asked for.
 */
import { HistoryListResponse, paths, type HistoryEntry } from '@solovis/shared';
import { useEffect, useRef, useState } from 'react';
import { read, type ReadFailure } from '../api/client';
import { useRead } from '../api/use-read';
import { describeSnapshot } from '../editing/describe';
import type { HistoryPanelProps } from '../history-contract';
import { describeFailure, Loaded } from '../reading';
import { Empty, Failure } from '../states';

export const HISTORY_PAGE = 20;

const BUTTON = 'rounded border border-slate-500 bg-white px-3 py-1 aria-disabled:opacity-50';
const OPERATIONS = { create: 'Created', update: 'Changed', delete: 'Removed' } as const;

type Subject = HistoryPanelProps['subject'];

function address({ kind, id }: Subject, before?: number): string {
  const query = new URLSearchParams({
    subjectKind: kind,
    subjectId: id,
    limit: String(HISTORY_PAGE),
    ...(before === undefined ? {} : { before: String(before) }),
  });
  return `${paths.history()}?${query.toString()}`;
}

/** Another subject reads from nothing, so no older page can carry over. */
export function HistoryPanel({ subject, refreshKey }: HistoryPanelProps) {
  const newest = useRead(address(subject), HistoryListResponse, refreshKey);
  return (
    <section aria-labelledby="history-heading" className="space-y-2 pt-4">
      <h2 id="history-heading" className="text-lg font-semibold">
        History
      </h2>
      {subject.kind === 'account' ? (
        <p className="rounded-md border border-blue-200 bg-blue-50 p-2 text-sm">
          Only changes to this account’s own overrides are listed. Changes to its plan are not
          included: see the plan’s page.
        </p>
      ) : null}
      <p className="text-sm text-slate-600">
        As last checked. Changes made elsewhere appear when you refresh. Who made a change is
        simulated: there is no sign-in.
      </p>
      <button
        type="button"
        className={BUTTON}
        onClick={() => {
          void newest.reload();
        }}
      >
        Refresh history
      </button>
      <Loaded read={newest} what="history">
        {(page) => (
          <>
            {/* A new time for every answer, so a refresh that finds nothing still shows. */}
            <ReadAt key={newest.version} />
            <Entries
              subject={subject}
              page={page}
              version={newest.version}
              refreshing={newest.loading}
            />
          </>
        )}
      </Loaded>
    </section>
  );
}

/** The time this appeared, which is when the newest entries were read. */
function ReadAt() {
  const [at] = useState(() => new Date().toISOString());
  return (
    <p className="text-sm text-slate-600">
      Checked at <time dateTime={at}>{at.slice(11, 19)} UTC</time>
    </p>
  );
}

/** Older pages continue one particular read of the newest entries. */
interface Older {
  readonly version: number;
  readonly items: readonly HistoryEntry[];
  readonly nextBefore: number | null;
  readonly loading: boolean;
  readonly failure: ReadFailure | null;
}

function useOlder(subject: Subject, page: HistoryListResponse, version: number) {
  const [held, setHeld] = useState<Older | null>(null);
  const pending = useRef<{ version: number; controller: AbortController } | null>(null);
  useEffect(
    () => () => {
      pending.current?.controller.abort();
    },
    [],
  );

  // A newer read of the newest page starts over: the pages would not join up.
  const older: Older =
    held?.version === version
      ? held
      : { version, items: [], nextBefore: page.nextBefore, loading: false, failure: null };

  async function more() {
    const before = older.nextBefore;
    if (before === null || pending.current?.version === version) return;
    pending.current?.controller.abort();
    const controller = new AbortController();
    pending.current = { version, controller };
    setHeld({ ...older, loading: true, failure: null });
    const answer = await read(address(subject, before), HistoryListResponse, controller.signal);
    // Overtaken by a newer read of the newest page.
    if (pending.current?.controller !== controller) return;
    pending.current = null;
    if (controller.signal.aborted) return;
    setHeld(
      answer.ok
        ? {
            version,
            items: [...older.items, ...answer.data.items],
            nextBefore: answer.data.nextBefore,
            loading: false,
            failure: null,
          }
        : { ...older, loading: false, failure: answer.failure },
    );
  }

  return { older, more };
}

function Entries({
  subject,
  page,
  version,
  refreshing,
}: {
  readonly subject: Subject;
  readonly page: HistoryListResponse;
  readonly version: number;
  /** The newest page is being read again because the person asked. */
  readonly refreshing: boolean;
}) {
  const { older, more } = useOlder(subject, page, version);
  const items = [...page.items, ...older.items];
  const count = `${String(items.length)} ${items.length === 1 ? 'change' : 'changes'} shown`;
  return (
    <>
      <p role="status" className="sr-only">
        {older.loading ? 'Loading older changes' : refreshing ? 'Refreshing history' : count}
      </p>
      {items.length === 0 ? <Empty>No changes have been made here.</Empty> : null}
      <ol className="space-y-2">
        {items.map((entry) => (
          <Change key={entry.id} subject={subject} entry={entry} />
        ))}
      </ol>
      {older.failure === null ? null : (
        <Failure>Could not load older changes. {describeFailure(older.failure)}</Failure>
      )}
      {/* Stays once there was an older page, so that the keyboard is not dropped. */}
      {page.nextBefore === null ? null : (
        <button
          type="button"
          className={BUTTON}
          aria-disabled={older.loading || older.nextBefore === null}
          onClick={() => void more()}
        >
          {older.nextBefore === null ? 'No older changes' : 'Load older changes'}
        </button>
      )}
    </>
  );
}

function Change({ subject, entry }: { readonly subject: Subject; readonly entry: HistoryEntry }) {
  const words = (side: HistoryEntry['before']) =>
    describeSnapshot(subject, side, entry.capabilityKey);
  return (
    <li className="rounded border border-slate-300 bg-white p-2">
      <p>
        <strong>
          {OPERATIONS[entry.operation]} {entry.capabilityKey}
        </strong>
        : {words(entry.before)} → {words(entry.after)}
      </p>
      <p className="text-sm text-slate-600">
        <time dateTime={entry.at}>
          {entry.at.slice(0, 10)} {entry.at.slice(11, 19)} UTC
        </time>
        , {entry.actor === null ? 'no identity given' : `${entry.actor} (simulated)`}
      </p>
      {entry.reason === null ? null : (
        <p className="text-sm">
          Reason: {/* Set apart, so that its own lines cannot pass for the entry's. */}
          <bdi className="mt-1 ml-2 block border-l-4 border-slate-400 pl-2 break-words whitespace-pre-wrap">
            {entry.reason}
          </bdi>
        </p>
      )}
    </li>
  );
}
