/** Every planned arrival is put in exactly one outcome (D7, D18 O25). */
import { DEADLINE_MS, ms, type Exchange } from './dispatch.ts';

export type Outcome =
  'successful' | 'queueFull' | 'deadline' | 'transport' | 'malformed' | 'status' | 'late';

export function outcomeOf(exchange: Exchange): Outcome {
  if (exchange.failure === 'queue-full') return 'queueFull';
  if (exchange.failure !== undefined) return exchange.failure;
  if (exchange.end === null) return 'transport';
  if (ms(BigInt(exchange.due), BigInt(exchange.end)) > DEADLINE_MS) return 'late';
  const wanted = exchange.method === 'GET' ? [200] : [200, 201];
  return wanted.includes(exchange.status ?? 0) ? 'successful' : 'status';
}

/** An edit counts only if the server says it changed something. */
export function editSucceeded(exchange: Exchange): boolean {
  if (outcomeOf(exchange) !== 'successful') return false;
  const body = JSON.parse(exchange.responseBody ?? 'null') as {
    changed?: unknown;
    policyRevision?: unknown;
  } | null;
  return body?.changed === true && Number.isSafeInteger(body.policyRevision);
}

function tally(exchanges: readonly Exchange[]) {
  const counts: Record<Outcome, number> = {
    successful: 0,
    queueFull: 0,
    deadline: 0,
    transport: 0,
    malformed: 0,
    status: 0,
    late: 0,
  };
  for (const exchange of exchanges) counts[outcomeOf(exchange)] += 1;
  return counts;
}

export function account(records: readonly Exchange[], windowEnd: bigint) {
  const reads = records.filter((r) => r.method === 'GET');
  const measured = reads.filter((r) => r.phase === 'measured');
  const warmup = reads.filter((r) => r.phase === 'warmup');
  const writes = records.filter((r) => r.method !== 'GET');
  const good = measured.filter((r) => outcomeOf(r) === 'successful');
  const inWindow = good.filter((r) => BigInt(r.end ?? 0) < windowEnd).length;
  return {
    warmup: { scheduled: warmup.length, ...tally(warmup) },
    measured: {
      scheduled: measured.length,
      ...tally(measured),
      /** Completed inside the window; only these count towards throughput. */
      inWindow,
      /** Completed after it: in the latency figures, not in throughput. */
      drained: good.length - inWindow,
    },
    writes: { scheduled: writes.length, succeeded: writes.filter(editSucceeded).length },
  };
}
