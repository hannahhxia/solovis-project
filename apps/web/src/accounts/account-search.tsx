/** Finding an account by part of its name or ID, a page at a time (O11, O13). */
import {
  AccountListResponse,
  DEFAULT_PAGE_LIMIT,
  SEARCH_MAX_CODE_POINTS,
  paths,
  type AccountSummary,
} from '@solovis/shared';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useRead } from '../api/use-read';
import { Loaded } from '../reading';
import { Empty } from '../states';

export const SEARCH_DELAY_MS = 250;

function PageButton({
  off,
  onClick,
  children,
}: {
  readonly off: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="rounded border border-slate-500 bg-white px-3 py-1 aria-disabled:opacity-50"
      aria-disabled={off}
      onClick={() => {
        if (!off) onClick();
      }}
    >
      {children}
    </button>
  );
}

/** Which results arrived, in words that differ from one page or search to the next. */
function announcementOf(
  data: AccountListResponse | null,
  { search, offset }: { readonly search: string; readonly offset: number },
): string {
  if (data === null) return '';
  const forWhat = search === '' ? '' : ` for ${search}`;
  if (data.items.length === 0) return `No accounts match${forWhat}`;
  const range = `${String(offset + 1)} to ${String(offset + data.items.length)}`;
  return `Accounts ${range} shown${forWhat}, page ${pageOf(offset, data.total)}`;
}

function pageOf(offset: number, total: number): string {
  const page = Math.floor(offset / DEFAULT_PAGE_LIMIT) + 1;
  return `${String(page)} of ${String(Math.ceil(total / DEFAULT_PAGE_LIMIT))}`;
}

export function AccountSearch({
  action,
}: {
  /** What each result offers: a link to it, or a button to pick it. */
  readonly action: (account: AccountSummary, describedBy: string) => ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [query, setQuery] = useState({ search: '', offset: 0 });

  useEffect(() => {
    const timer = setTimeout(() => {
      const search = text.trim();
      // A new search starts at its first page.
      setQuery((now) => (now.search === search ? now : { search, offset: 0 }));
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);

  const parameters = new URLSearchParams({
    ...(query.search === '' ? {} : { search: query.search }),
    limit: String(DEFAULT_PAGE_LIMIT),
    offset: String(query.offset),
  });
  // A new address aborts the old read, so a late answer is never shown.
  const accounts = useRead(`${paths.accounts()}?${parameters.toString()}`, AccountListResponse);
  // `null` while loading, so that a second press cannot skip a page.
  const next = accounts.data?.nextOffset ?? null;
  const turnTo = (offset: number) => {
    setQuery((now) => ({ ...now, offset }));
  };

  return (
    <div className="space-y-2">
      <p>
        <label htmlFor={id} className="mr-2">
          Search by name or account ID
        </label>
        <input
          id={id}
          type="search"
          className="w-full rounded border border-slate-400 bg-white px-2 py-1"
          maxLength={SEARCH_MAX_CODE_POINTS}
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </p>
      {/* Always present: a region that arrives already filled is often not read out. */}
      <p role="status" className="sr-only">
        {announcementOf(accounts.data, query)}
      </p>
      <Loaded read={accounts} what="accounts">
        {({ items }) => (
          <>
            {items.length === 0 ? <Empty>No accounts match.</Empty> : null}
            <ul className="space-y-1">
              {items.map((account) => (
                <li
                  key={account.id}
                  className="flex flex-wrap items-baseline gap-2 rounded-lg border border-slate-200 bg-white p-2"
                >
                  {action(account, `${id}-${account.id}`)}
                  <span id={`${id}-${account.id}`} className="text-sm text-slate-600">
                    {account.id}, plan {account.planId}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Loaded>
      {/* Outside the results and never `disabled`, so that paging keeps the keyboard. */}
      <div className="flex gap-2">
        <PageButton
          off={query.offset === 0}
          onClick={() => {
            turnTo(Math.max(0, query.offset - DEFAULT_PAGE_LIMIT));
          }}
        >
          Previous page
        </PageButton>
        {accounts.data === null || accounts.data.total === 0 ? null : (
          <span className="self-center text-sm text-slate-600">
            Page {pageOf(query.offset, accounts.data.total)}
          </span>
        )}
        <PageButton
          off={next === null}
          onClick={() => {
            if (next !== null) turnTo(next);
          }}
        >
          Next page
        </PageButton>
      </div>
    </div>
  );
}
