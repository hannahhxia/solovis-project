/**
 * Sending on schedule (D18 O25). Reads are open-loop: a slow reply never slows
 * the arrivals, and an arrival that cannot be sent is recorded, not skipped.
 * The clock, the sleep and `fetch` are passed in so that tests can drive them.
 */
import type { ScheduledRequest } from '../checker/schedule.ts';
import type { TraceRequest } from '../checker/trace.ts';

export const MAX_IN_FLIGHT = 128;
export const MAX_QUEUED = 256;
export const DEADLINE_MS = 2_000;

export interface Clock {
  now(): bigint;
  sleep(milliseconds: number): Promise<unknown>;
}

export const realClock: Clock = {
  now: () => process.hrtime.bigint(),
  sleep: (milliseconds) => new Promise((settle) => setTimeout(settle, milliseconds)),
};

export type Phase = TraceRequest['phase'];

export interface Exchange extends TraceRequest {
  readonly due: string;
  /** When the scheduler queued it. Kept for figures, not written to the trace. */
  queued?: bigint;
}

export interface Outgoing {
  readonly body: string | null;
  readonly actor: string | null;
}

export const NOTHING: Outgoing = { body: null, actor: null };

export const ms = (from: bigint, to: bigint) => Number(to - from) / 1e6;

/** A planned request that has not been answered. */
export function unanswered(
  planned: ScheduledRequest,
  phase: Phase,
  start: bigint,
  outgoing: Outgoing = NOTHING,
): Exchange {
  return {
    kind: 'request',
    phase,
    seq: planned.seq,
    method: planned.method,
    path: planned.path,
    actor: outgoing.actor,
    requestBody: outgoing.body,
    due: planned.due,
    start: String(start),
    end: null,
    status: null,
    cacheControl: null,
    responseBody: null,
  };
}

let eventSequence = 0;

/** Sends one request within two seconds of when it was due. */
export async function send(
  base: string,
  planned: ScheduledRequest,
  phase: Phase,
  outgoing: Outgoing,
  clock: Clock = realClock,
  request: typeof fetch = fetch,
  dispatchBefore?: bigint,
): Promise<Exchange> {
  const start = clock.now();
  const exchange = unanswered(planned, phase, start, outgoing);
  const remaining = Math.ceil(DEADLINE_MS - ms(BigInt(planned.due), start));
  if (remaining <= 0 || (dispatchBefore !== undefined && start >= dispatchBefore))
    return { ...exchange, failure: 'deadline' };
  const headers = {
    ...(outgoing.body === null ? {} : { 'content-type': 'application/json' }),
    ...(outgoing.actor === null ? {} : { 'x-acting-as': outgoing.actor }),
  };
  const signal = AbortSignal.timeout(remaining);
  const startEvent = eventSequence++;
  try {
    const response = await request(base + planned.path, {
      method: planned.method,
      redirect: 'error',
      headers,
      ...(outgoing.body === null ? {} : { body: outgoing.body }),
      signal,
    });
    const responseBody = await response.text();
    const answered = {
      ...exchange,
      status: response.status,
      cacheControl: response.headers.get('cache-control'),
      responseBody,
      startEvent,
    };
    try {
      JSON.parse(responseBody);
    } catch {
      return {
        ...answered,
        end: String(clock.now()),
        endEvent: eventSequence++,
        failure: 'malformed',
      };
    }
    return { ...answered, end: String(clock.now()), endEvent: eventSequence++ };
  } catch (error) {
    const timedOut = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
    return { ...exchange, startEvent, failure: timedOut ? 'deadline' : 'transport' };
  }
}

/** Offers each planned read when it is due, whatever is still outstanding. */
export async function openLoop(
  plan: readonly ScheduledRequest[],
  phase: Phase,
  read: (planned: ScheduledRequest) => Promise<Exchange>,
  clock: Clock = realClock,
  limits = { inFlight: MAX_IN_FLIGHT, queued: MAX_QUEUED },
): Promise<Exchange[]> {
  const results: Exchange[] = [];
  let inFlight = 0;
  const queue: { planned: ScheduledRequest; queued: bigint }[] = [];
  let next = 0;
  const pump = () => {
    while (inFlight < limits.inFlight) {
      const item = queue.shift();
      if (item === undefined) return;
      inFlight += 1;
      void read(item.planned).then((result) => {
        result.queued = item.queued;
        results.push(result);
        inFlight -= 1;
        pump();
      });
    }
  };
  while (next < plan.length) {
    const at = clock.now();
    for (let planned = plan[next]; planned !== undefined; planned = plan[++next]) {
      if (BigInt(planned.due) > at) break;
      // Fill free places first, so that only a truly full queue refuses.
      pump();
      if (queue.length >= limits.queued) {
        results.push({ ...unanswered(planned, phase, clock.now()), failure: 'queue-full' });
      } else queue.push({ planned, queued: clock.now() });
    }
    pump();
    await clock.sleep(1);
  }
  while (inFlight > 0 || queue.length > 0) await clock.sleep(1);
  return results;
}
