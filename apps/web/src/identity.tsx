/**
 * The simulated identity sent with edits (O13). A label, not a sign-in: it is
 * kept in memory only and proves nothing about who is using the page.
 */
import { ActorListResponse, paths } from '@solovis/shared';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useRead } from './api/use-read';

interface Identity {
  /** `null` sends no actor. */
  readonly actor: string | null;
  readonly choose: (actor: string | null) => void;
  /** `null` while loading. */
  readonly actors: readonly string[] | null;
  readonly failed: boolean;
}

const IdentityContext = createContext<Identity | null>(null);

export function IdentityProvider({ children }: { readonly children: ReactNode }) {
  const [actor, choose] = useState<string | null>(null);
  const { data, failure } = useRead(paths.actors(), ActorListResponse);
  const value = { actor, choose, actors: data?.items ?? null, failed: failure !== null };
  return <IdentityContext value={value}>{children}</IdentityContext>;
}

export function useIdentity(): Identity {
  const identity = useContext(IdentityContext);
  if (identity === null) throw new Error('useIdentity needs an IdentityProvider');
  return identity;
}

export function IdentityPicker() {
  const { actor, choose, actors, failed } = useIdentity();
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor="identity" className="font-medium">
        Acting as (simulated)
      </label>
      <select
        id="identity"
        className="rounded border border-slate-400 bg-white px-2 py-1"
        value={actor ?? ''}
        onChange={(event) => {
          choose(event.target.value === '' ? null : event.target.value);
        }}
      >
        <option value="">None</option>
        {actors?.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <span className="text-slate-600">
        {failed ? 'Identities could not be loaded. ' : ''}A label only: there is no sign-in.
      </span>
    </div>
  );
}
