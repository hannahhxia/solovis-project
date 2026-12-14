import { isDeepStrictEqual } from 'node:util';
import type { TraceRequest } from './trace.ts';

export interface ScheduledRequest {
  readonly seq: number;
  readonly method: 'GET' | 'PUT' | 'POST';
  readonly path: string;
  /** The `X-Acting-As` value planned, or `null`. */
  readonly actor: string | null;
  readonly due: string;
  /** The planned request body, excluding the token learned from earlier writes. */
  readonly intent: object | null;
}

export function scheduleMismatch(
  schedule: unknown,
  requests: readonly TraceRequest[],
): string | undefined {
  if (!Array.isArray(schedule) || schedule.length !== requests.length) {
    return 'request count differs from the arrival schedule';
  }
  const bySlot = new Map(requests.map((request) => [request.seq, request]));
  const slots: readonly unknown[] = schedule;
  for (const [index, slot] of slots.entries()) {
    if (typeof slot !== 'object' || slot === null) return 'invalid planned slot';
    const planned = slot as Partial<ScheduledRequest>;
    if (
      planned.seq !== index ||
      typeof planned.due !== 'string' ||
      !/^(0|[1-9][0-9]*)$/.test(planned.due) ||
      (planned.method !== 'GET' && planned.method !== 'PUT' && planned.method !== 'POST') ||
      typeof planned.path !== 'string'
    ) {
      return `invalid planned slot ${String(index)}`;
    }
    const actual = bySlot.get(planned.seq);
    if (
      actual === undefined ||
      actual.method !== planned.method ||
      actual.path !== planned.path ||
      actual.actor !== planned.actor ||
      actual.due !== planned.due ||
      BigInt(actual.start) < BigInt(planned.due)
    ) {
      return `capture differs from planned slot ${String(index)}`;
    }
    try {
      if (planned.method === 'GET') {
        if (planned.intent !== null || actual.requestBody !== null) return 'unexpected GET body';
      } else if (actual.end !== null || actual.requestBody !== null) {
        const { expectedRevision: _, ...intent } = JSON.parse(actual.requestBody ?? '') as {
          expectedRevision: unknown;
        };
        if (!isDeepStrictEqual(intent, planned.intent)) {
          return `write intent differs at slot ${String(index)}`;
        }
      }
    } catch {
      return `unreadable write intent at slot ${String(index)}`;
    }
  }
  return undefined;
}
