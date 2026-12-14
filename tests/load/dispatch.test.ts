// M5-T02: the scheduler, deadline and accounting, on a clock the test moves.
import { describe, expect, it } from 'vitest';
import type { ScheduledRequest } from '../../benchmarks/checker/schedule.ts';
import { account, editSucceeded, outcomeOf } from '../../benchmarks/load/accounting.ts';
import {
  DEADLINE_MS,
  openLoop,
  send,
  unanswered,
  type Clock,
  type Exchange,
} from '../../benchmarks/load/dispatch.ts';

const MS = 1_000_000n;

const planned = (seq: number, dueMs: number, method: 'GET' | 'PUT' = 'GET'): ScheduledRequest => ({
  seq,
  method,
  path: `/r/${String(seq)}`,
  actor: null,
  intent: null,
  due: String(BigInt(dueMs) * MS),
});

/** Time passes only when the scheduler sleeps; replies land at their time. */
function fakeClock() {
  let at = 0n;
  const waiting: { due: bigint; settle: () => void }[] = [];
  const clock: Clock = {
    now: () => at,
    async sleep(milliseconds) {
      at += BigInt(milliseconds) * MS;
      for (const item of waiting.filter((w) => w.due <= at)) {
        waiting.splice(waiting.indexOf(item), 1);
        item.settle();
      }
      await new Promise((settle) => setImmediate(settle));
    },
  };
  const reply = (slot: ScheduledRequest, afterMs: number): Promise<Exchange> => {
    const start = at;
    return new Promise((settle) => {
      waiting.push({
        due: start + BigInt(afterMs) * MS,
        settle: () => {
          settle({
            ...unanswered(slot, 'measured', start),
            status: 200,
            responseBody: '{}',
            end: String(start + BigInt(afterMs) * MS),
          });
        },
      });
    });
  };
  return { clock, reply };
}

describe('the open loop', () => {
  it('sends each arrival when due, without waiting for replies', async () => {
    const { clock, reply } = fakeClock();
    const plan = [planned(0, 0), planned(1, 10), planned(2, 20)];
    const results = await openLoop(plan, 'measured', (slot) => reply(slot, 100), clock);
    const starts = [...results].sort((a, b) => a.seq - b.seq).map((r) => BigInt(r.start) / MS);
    expect(starts).toEqual([0n, 10n, 20n]);
  });

  it('queues beyond the limit, and records a refusal when the queue is full', async () => {
    const { clock, reply } = fakeClock();
    const plan = Array.from({ length: 6 }, (_, seq) => planned(seq, 0));
    const limits = { inFlight: 2, queued: 3 };
    const results = await openLoop(plan, 'measured', (s) => reply(s, 50), clock, limits);
    const bySeq = [...results].sort((a, b) => a.seq - b.seq);
    expect(bySeq).toHaveLength(6);
    expect(bySeq.map((r) => r.failure ?? 'sent')).toEqual([
      'sent',
      'sent',
      'sent',
      'sent',
      'sent',
      'queue-full',
    ]);
    // The queued three wait for a place rather than being dropped.
    expect(bySeq.slice(0, 5).map((r) => BigInt(r.start) / MS)).toEqual([0n, 0n, 50n, 50n, 100n]);
  });
});

describe('one request', () => {
  const clockAt = (milliseconds: number): Clock => ({
    now: () => BigInt(milliseconds) * MS,
    sleep: () => Promise.resolve(),
  });
  const answering = (body: string, status = 200) =>
    (() =>
      Promise.resolve(
        new Response(body, { status, headers: { 'cache-control': 'no-store' } }),
      )) as typeof fetch;
  const failing = (name: string) =>
    (() => Promise.reject(new DOMException('x', name))) as typeof fetch;

  it('records the exact answer, its caching header and what was sent', async () => {
    let seen: { headers?: unknown } = {};
    const request = ((url: string, init: { headers?: unknown }) => {
      seen = init;
      return answering('{"a":1.0}')(url);
    }) as typeof fetch;
    const outgoing = { body: '{"value":1}', actor: 'demo-admin-1' };
    const result = await send('', planned(1, 0, 'PUT'), 'measured', outgoing, clockAt(1), request);
    expect(result).toMatchObject({
      status: 200,
      responseBody: '{"a":1.0}',
      cacheControl: 'no-store',
      actor: 'demo-admin-1',
      requestBody: '{"value":1}',
      end: String(MS),
    });
    expect(result.failure).toBeUndefined();
    expect(seen.headers).toEqual({
      'content-type': 'application/json',
      'x-acting-as': 'demo-admin-1',
    });
  });

  it('is not sent once two seconds have passed since it was due', async () => {
    let sent = 0;
    const request = (() => {
      sent += 1;
      return answering('{}')('');
    }) as typeof fetch;
    const late = clockAt(DEADLINE_MS);
    const result = await send(
      '',
      planned(1, 0),
      'measured',
      { body: null, actor: null },
      late,
      request,
    );
    expect([result.failure, sent]).toEqual(['deadline', 0]);
  });

  it('does not send an edit in drain even if its due-time deadline has not elapsed', async () => {
    let sent = 0;
    const request = (() => {
      sent += 1;
      return answering('{}')('');
    }) as typeof fetch;
    const result = await send(
      '',
      planned(1, 0, 'PUT'),
      'measured',
      { body: null, actor: null },
      clockAt(1),
      request,
      MS,
    );
    expect([result.failure, sent]).toEqual(['deadline', 0]);
  });

  it.each([
    ['deadline', failing('TimeoutError')],
    ['transport', failing('TypeError')],
    ['malformed', answering('not json')],
  ] as const)('records a %s failure', async (failure, request) => {
    const nothing = { body: null, actor: null };
    const result = await send('', planned(1, 0), 'measured', nothing, clockAt(1), request);
    expect(result.failure).toBe(failure);
  });
});

describe('accounting', () => {
  const read = (seq: number, over: Partial<Exchange> = {}): Exchange => ({
    ...unanswered(planned(seq, 0), 'measured', 0n),
    status: 200,
    responseBody: '{}',
    end: String(5n * MS),
    ...over,
  });
  const write = (seq: number, status: number, body: object): Exchange =>
    read(seq, { method: 'PUT', status, responseBody: JSON.stringify(body) });

  it('puts every arrival in exactly one outcome', () => {
    const records = [
      read(0),
      read(1, { end: String(2_001n * MS) }),
      read(2, { status: 503 }),
      read(3, { failure: 'queue-full', end: null }),
      read(4, { failure: 'deadline', end: null }),
      read(5, { failure: 'transport', end: null }),
      read(6, { failure: 'malformed' }),
      read(7, { end: String(2_000n * MS) }),
      read(8, { phase: 'warmup' }),
      write(9, 201, { changed: true, policyRevision: 1 }),
      write(10, 200, { changed: false, policyRevision: 1 }),
    ];
    const totals = account(records, 1_000n * MS);
    expect(totals.measured).toEqual({
      scheduled: 8,
      successful: 2,
      late: 1,
      status: 1,
      queueFull: 1,
      deadline: 1,
      transport: 1,
      malformed: 1,
      inWindow: 1,
      drained: 1,
    });
    expect(totals.warmup).toMatchObject({ scheduled: 1, successful: 1 });
    expect(totals.writes).toEqual({ scheduled: 2, succeeded: 1 });
  });

  it('counts an edit only when it changed something, in time', () => {
    const changed = { changed: true, policyRevision: 3 };
    expect(editSucceeded(write(1, 200, changed))).toBe(true);
    expect(editSucceeded(write(1, 409, changed))).toBe(false);
    expect(outcomeOf(write(1, 201, changed))).toBe('successful');
    expect(outcomeOf(read(1, { status: 201 }))).toBe('status');
    expect(editSucceeded({ ...write(1, 200, changed), end: String(2_001n * MS) })).toBe(false);
  });
});
