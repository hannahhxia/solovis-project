/** Reading server data for a page, ignoring answers that are no longer wanted. */
import type { Static, TSchema } from 'typebox';
import { useCallback, useEffect, useRef, useState } from 'react';
import { read, type ReadFailure, type ReadResult } from './client';

export interface Read<T> {
  /** The last good answer for this address. A later failure does not remove it. */
  readonly data: T | null;
  readonly failure: ReadFailure | null;
  readonly loading: boolean;
  /** Which request `data` came from. It rises with every good answer; 0 before the first. */
  readonly version: number;
  /** Resolves with the newest answer, even if another reload overtook this one. */
  readonly reload: () => Promise<ReadResult<T>>;
}

interface Held<T> {
  readonly url: string;
  readonly data: T | null;
  readonly version: number;
  readonly failure: ReadFailure | null;
}

/** `rereadWhen` reads the same address again each time it changes. */
export function useRead<S extends TSchema>(
  url: string,
  schema: S,
  rereadWhen = 0,
): Read<Static<S>> {
  type T = Static<S>;
  const [held, setHeld] = useState<Held<T> | null>(null);
  const [pending, setPending] = useState(true);
  const latest = useRef<{ controller: AbortController; answer: Promise<ReadResult<T>> } | null>(
    null,
  );
  // The address on screen now; `null` once the page is gone.
  const wanted = useRef<string | null>(url);
  const [seen, setSeen] = useState(url);
  const requests = useRef(0);
  // Another address starts from nothing, even one that was read before.
  if (seen !== url) {
    setSeen(url);
    setHeld(null);
    setPending(true);
  }

  const load = useCallback((): Promise<ReadResult<T>> => {
    const unwanted: ReadResult<T> = { ok: false, failure: { kind: 'aborted' } };
    // A save that finishes late must not read an address the page has left.
    if (wanted.current !== url) return Promise.resolve(unwanted);
    latest.current?.controller.abort();
    const controller = new AbortController();
    const number = ++requests.current;
    const answer = read(url, schema, controller.signal).then(
      (result): Promise<ReadResult<T>> | ReadResult<T> => {
        if (wanted.current !== url) return unwanted;
        const newest = latest.current;
        // Overtaken: the sequence guard holds even if the abort came too late.
        if (newest !== null && newest.controller !== controller) return newest.answer;
        if (!controller.signal.aborted) {
          setPending(false);
          setHeld((before) =>
            result.ok
              ? { url, data: result.data, version: number, failure: null }
              : {
                  url,
                  data: before?.url === url ? before.data : null,
                  version: before?.url === url ? before.version : 0,
                  failure: result.failure,
                },
          );
        }
        return result;
      },
    );
    latest.current = { controller, answer };
    return answer;
  }, [url, schema]);

  const reload = useCallback(() => {
    // Nothing would ever clear the flag for an address that will not be read.
    if (wanted.current === url) setPending(true);
    return load();
  }, [load, url]);

  useEffect(() => {
    wanted.current = url;
    void load();
    return () => {
      wanted.current = null;
      latest.current?.controller.abort();
    };
  }, [load, url, rereadWhen]);

  // What was read for another address is never shown under this one.
  const current = held?.url === url ? held : null;
  return {
    data: current?.data ?? null,
    failure: current?.failure ?? null,
    loading: pending || current === null,
    version: current?.version ?? 0,
    reload,
  };
}
