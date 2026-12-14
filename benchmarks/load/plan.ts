import type { ScheduledRequest } from '../checker/schedule.ts';
import type { createWorkload } from './workload.ts';

type Workload = ReturnType<typeof createWorkload>;
type Edit = ReturnType<Workload['edit']>;

export function planReads(
  workload: Workload,
  count: number,
  firstSeq: number,
  start: bigint,
  rate: number,
): ScheduledRequest[] {
  return Array.from({ length: count }, (_, i) => {
    const { accountId, capabilityKey } = workload.read(i);
    return {
      seq: firstSeq + i,
      method: 'GET',
      path: `/v1/accounts/${accountId}/entitlements/${capabilityKey}`,
      actor: null,
      intent: null,
      due: String(start + BigInt(Math.round((i * 1e9) / rate))),
    };
  });
}

export function planWrites(
  planned: readonly Edit[],
  firstSeq: number,
  windowStart: bigint,
): ScheduledRequest[] {
  return planned.map((edit, k): ScheduledRequest => ({
    seq: firstSeq + k,
    method: edit.method,
    path: edit.path,
    actor: edit.actor,
    intent: edit.fields,
    due: String(windowStart + BigInt((k + 0.5) * 1e9)),
  }));
}
