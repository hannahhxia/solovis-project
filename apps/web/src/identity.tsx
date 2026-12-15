/**
 * The simulated identity sent with edits (O13). A label, not a sign-in: it is
 * kept in memory only and proves nothing about who is using the page.
 */
import { ActorListResponse, paths } from '@solovis/shared';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useRead } from './api/use-read';

interface Identity {
  /**
   * The first configured identity until another is chosen. `null` until the list
   * has loaded, and editors hold saving until then.
   */
  readonly actor: string | null;
  readonly choose: (actor: string) => void;
  /** `null` while loading. */
  readonly actors: readonly string[] | null;
  readonly failed: boolean;
  readonly retry: () => void;
}

const IdentityContext = createContext<Identity | null>(null);

export function IdentityProvider({ children }: { readonly children: ReactNode }) {
  const [chosen, choose] = useState<string | null>(null);
  const { data, failure, reload } = useRead(paths.actors(), ActorListResponse);
  const actor = chosen ?? data?.items[0] ?? null;
  const value = {
    actor,
    choose,
    actors: data?.items ?? null,
    failed: failure !== null,
    retry: () => void reload(),
  };
  return <IdentityContext value={value}>{children}</IdentityContext>;
}

export function useIdentity(): Identity {
  const identity = useContext(IdentityContext);
  if (identity === null) throw new Error('useIdentity needs an IdentityProvider');
  return identity;
}

export function IdentityPicker() {
  const { actor, choose, actors, failed, retry } = useIdentity();
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor="identity" className="font-medium">
        Admin:
      </label>
      <select
        id="identity"
        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-slate-900"
        value={actor ?? ''}
        onChange={(event) => {
          choose(event.target.value);
        }}
      >
        {actors === null ? <option value="">{failed ? 'Unavailable' : 'Loading…'}</option> : null}
        {actors?.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      {failed && actors === null ? (
        <button type="button" className="rounded-md border border-white px-2 py-1" onClick={retry}>
          Try again
        </button>
      ) : null}
      <span className="text-blue-100">
        {failed ? 'Identities could not be loaded. ' : ''}A label only: there is no sign-in.
      </span>
    </div>
  );
}
