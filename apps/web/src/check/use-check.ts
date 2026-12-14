/** One entitlement check, answered by the server and true only when asked (O13). */
import { EvaluationResponse, paths } from '@solovis/shared';
import { useEffect, useRef, useState } from 'react';
import { read, type ReadFailure } from '../api/client';
import { usePolicyChanges } from '../policy-changes';

export type Check =
  | { readonly status: 'idle' }
  | { readonly status: 'checking' }
  | {
      readonly status: 'done';
      readonly result: EvaluationResponse;
      /** How many policy changes were known when it was asked. */
      readonly asOf: number;
    }
  | { readonly status: 'failed'; readonly failure: ReadFailure };

export function useCheck() {
  const { count } = usePolicyChanges();
  const [check, setCheck] = useState<Check>({ status: 'idle' });
  const latest = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      latest.current?.abort();
    },
    [],
  );

  return {
    check,
    /** Policy changed after this was asked, so it may no longer hold. */
    stale: check.status === 'done' && check.asOf !== count,
    /** For a change of selection: no answer to the old question may appear. */
    clear: () => {
      latest.current?.abort();
      latest.current = null;
      setCheck({ status: 'idle' });
    },
    run: async (accountId: string, capabilityKey: string) => {
      latest.current?.abort();
      const controller = new AbortController();
      latest.current = controller;
      const asOf = count;
      setCheck({ status: 'checking' });
      const answer = await read(
        paths.evaluation(accountId, capabilityKey),
        EvaluationResponse,
        controller.signal,
      );
      // Overtaken or cleared while waiting, even if the abort came too late.
      if (latest.current !== controller) return;
      if (!answer.ok) {
        setCheck({ status: 'failed', failure: answer.failure });
      } else if (answer.data.accountId !== accountId || answer.data.capability !== capabilityKey) {
        setCheck({ status: 'failed', failure: { kind: 'unavailable' } });
      } else {
        setCheck({ status: 'done', result: answer.data, asOf });
      }
    },
  };
}
