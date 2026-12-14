/**
 * The simulated identity sent with edits (O13). A label, not a sign-in: it is
 * kept in memory only and proves nothing about who is using the page.
 */
import { ROUTES } from '@solovis/shared';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const TIMEOUT_MS = 5_000;

interface Identity {
  /** `null` sends no actor. */
  readonly actor: string | null;
  readonly choose: (actor: string | null) => void;
  /** `null` while loading. */
  readonly actors: readonly string[] | null;
  readonly failed: boolean;
}

const IdentityContext = createContext<Identity | null>(null);

function actorsIn(body: unknown): readonly string[] | null {
  if (typeof body !== 'object' || body === null || !('items' in body)) return null;
  const { items } = body;
  return Array.isArray(items) && items.every((item) => typeof item === 'string') ? items : null;
}

export function IdentityProvider({ children }: { readonly children: ReactNode }) {
  const [actor, choose] = useState<string | null>(null);
  const [actors, setActors] = useState<readonly string[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(TIMEOUT_MS)]);
      const response = await fetch(ROUTES.actors, { signal });
      const found = response.ok ? actorsIn(await response.json()) : null;
      if (controller.signal.aborted) return;
      if (found === null) setFailed(true);
      else setActors(found);
    };
    load().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
    };
  }, []);

  return <IdentityContext value={{ actor, choose, actors, failed }}>{children}</IdentityContext>;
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
