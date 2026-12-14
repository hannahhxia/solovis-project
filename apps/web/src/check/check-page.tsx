/** Ask the server whether one account has one capability, and why (M4-T05). */
import { CapabilityListResponse, paths, type AccountSummary } from '@solovis/shared';
import { useId, useState } from 'react';
import { AccountSearch } from '../accounts/account-search';
import { useRead } from '../api/use-read';
import { describeFailure, Loaded } from '../reading';
import { Failure } from '../states';
import { Explanation } from './explanation';
import { useCheck } from './use-check';

const BUTTON = 'rounded border border-slate-500 bg-white px-3 py-1 disabled:opacity-50';

export function CheckPage() {
  const id = useId();
  const capabilities = useRead(paths.capabilities(), CapabilityListResponse);
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [capabilityKey, setCapabilityKey] = useState('');
  const { check, stale, clear, run } = useCheck();
  const ready = account !== null && capabilityKey !== '';

  return (
    <>
      <h1 className="text-xl font-semibold">Check entitlement</h1>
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
      {check.status === 'checking' ? <p role="status">Checking…</p> : null}
      {check.status === 'failed' ? <Failure>{describeFailure(check.failure)}</Failure> : null}
      {check.status === 'done' ? <Explanation result={check.result} stale={stale} /> : null}
    </>
  );
}
