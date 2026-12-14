import { isDeepStrictEqual } from 'node:util';
import { isRecord } from '../checker/json.ts';
import { scheduleMismatch } from '../checker/schedule.ts';
import type { Exchange } from '../load/dispatch.ts';
import { planReads, planWrites } from '../load/plan.ts';
import { createWorkload } from '../load/workload.ts';
import type { SeedManifest } from '../../tests/reference/manifest.ts';
import type { RunFacts } from './judge.ts';

export function captureEvidence(
  facts: RunFacts,
  manifest: SeedManifest,
  requests: readonly Exchange[],
  windowStart: bigint,
  historyPages: number,
  savedSchedule: unknown,
): string[] {
  const errors: string[] = [];
  if (
    facts.run.profile !== manifest.identity.profile ||
    (facts.run.profile === 'acceptance' &&
      (manifest.accounts.length !== 100_000 ||
        manifest.plans.length !== 5 ||
        manifest.capabilities.length !== 50 ||
        manifest.planGrants.length !== 125 ||
        manifest.overrides.length !== 20_000))
  )
    errors.push('manifest does not match the declared fixture');
  const { offeredRate, warmupSeconds, windowSeconds, warmupStart, edits } = facts.run;
  const warmupCount = offeredRate * warmupSeconds;
  const readCount = offeredRate * windowSeconds;
  if (
    !Number.isSafeInteger(warmupCount) ||
    warmupCount < 0 ||
    !Number.isSafeInteger(readCount) ||
    readCount < 1 ||
    !Number.isSafeInteger(windowSeconds) ||
    windowSeconds < 1 ||
    !Number.isSafeInteger(offeredRate) ||
    offeredRate < 1 ||
    typeof warmupStart !== 'string' ||
    !/^(0|[1-9][0-9]*)$/.test(warmupStart) ||
    requests.length !== warmupCount + readCount + (edits ? windowSeconds : 0)
  ) {
    errors.push('capture parameters do not describe the recorded arrivals');
  } else {
    const workload = createWorkload(manifest);
    const expected = [
      ...planReads(workload, warmupCount, 0, BigInt(warmupStart), offeredRate),
      ...planReads(workload, readCount, warmupCount, windowStart, offeredRate),
      ...planWrites(
        Array.from({ length: edits ? windowSeconds : 0 }, (_, k) => workload.edit(k)),
        warmupCount + readCount,
        windowStart,
      ),
    ];
    if (
      !isDeepStrictEqual(savedSchedule, expected) ||
      scheduleMismatch(expected, requests) !== undefined ||
      requests.some(
        (request) => request.phase !== (request.seq < warmupCount ? 'warmup' : 'measured'),
      )
    ) {
      errors.push('capture does not match the deterministic workload schedule');
    }
  }

  const statuses: Record<string, number> = {};
  if (historyPages > 0) statuses['200'] = historyPages;
  for (const request of requests) {
    if (request.status !== null) {
      const code = String(request.status);
      statuses[code] = (statuses[code] ?? 0) + 1;
    }
  }
  if (
    !isRecord(facts.server.metrics) ||
    !isDeepStrictEqual(facts.server.metrics['statuses'], statuses)
  ) {
    errors.push('captured responses do not reconcile with server status counters');
  }
  if (
    requests.some(
      (request) =>
        request.end !== null &&
        (request.startEvent === undefined || request.endEvent === undefined),
    )
  ) {
    errors.push('answered requests are missing event order');
  }
  return errors;
}
