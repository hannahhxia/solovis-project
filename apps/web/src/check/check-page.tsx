/** Ask the server whether one account has one capability, and why (M4-T05). */
import { CapabilityListResponse, paths, type AccountSummary } from '@solovis/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { AccountSearch } from '../accounts/account-search';
import { useRead } from '../api/use-read';
import { describeFailure, Loaded } from '../reading';
import { Failure } from '../states';
import { Explanation } from './explanation';
import { useCheck, type Check } from './use-check';

const BUTTON = 'rounded border border-slate-500 bg-white px-3 py-1 disabled:opacity-50';

/** What a screen reader is told as the check progresses. */
function announcementOf(check: Check, stale: boolean): string {
  if (check.status === 'checking') return 'Checking…';
  if (check.status !== 'done') return '';
  const { allowed, value, accountId, capability } = check.result;
  const decision = allowed
    ? `Allowed, value ${value === true ? 'granted' : String(value)}`
    : 'Denied';
  return `${stale ? 'Out of date. It was: ' : ''}${decision}, ${accountId}, ${capability}`;
}

/** Selecting an account removes the control that was used, so focus moves on. */
function useFocusAfterSelecting(account: AccountSummary | null) {
  const area = useRef<HTMLDivElement>(null);
  const previous = useRef(account);
  useEffect(() => {
    if (previous.current === account) return;
    previous.current = account;
    const next = account === null ? 'input[type="search"]' : 'select';
    area.current?.querySelector<HTMLElement>(next)?.focus();
  }, [account]);
  return area;
}

export function CheckPage() {
  const id = useId();
  const capabilities = useRead(paths.capabilities(), CapabilityListResponse);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [capabilityKey, setCapabilityKey] = useState('');
  const { check, stale, clear, run } = useCheck();
  const ready = account !== null && capabilityKey !== '';
  const area = useFocusAfterSelecting(account);

  return (
    <div ref={area} className="space-y-3">
      <h1 className="text-xl font-semibold">Check entitlement</h1>
      {/* Always present: a region that arrives already filled is often not read out. */}
      <p role="status" className="sr-only">
        {announcementOf(check, stale)}
      </p>
      {account === null ? (
        <AccountSearch
          action={(found) => (
            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                clear();
                setAccount(found);
              }}
            >
              Select {found.name}
            </button>
          )}
        />
      ) : (
        <p className="flex flex-wrap items-baseline gap-2">
          <span>
            Account: <strong>{account.name}</strong> ({account.id}, plan {account.planId})
          </span>
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              clear();
              setAccount(null);
            }}
          >
            Change account
          </button>
        </p>
      )}
      <Loaded read={capabilities} what="capabilities">
        {({ items }) => (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (ready) void run(account.id, capabilityKey);
            }}
          >
            <label htmlFor={id}>Capability</label>
            <select
              id={id}
              className="rounded border border-slate-400 bg-white px-2 py-1"
              value={capabilityKey}
              onChange={(event) => {
                clear();
                setCapabilityKey(event.target.value);
              }}
            >
              <option value="">Choose…</option>
              {items.map((capability) => (
                <option key={capability.key} value={capability.key}>
                  {capability.key}
                </option>
              ))}
            </select>
            <button type="submit" className={BUTTON} disabled={!ready}>
              Check
            </button>
          </form>
        )}
      </Loaded>
      {check.status === 'checking' ? <p aria-hidden="true">Checking…</p> : null}
      {check.status === 'failed' ? <Failure>{describeFailure(check.failure)}</Failure> : null}
      {check.status === 'done' ? <Explanation result={check.result} stale={stale} /> : null}
    </div>
  );
}
