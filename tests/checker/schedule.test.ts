/** The checker holds a capture to its planned arrivals: none missing, extra or altered (O26). */
import { describe, expect, it } from 'vitest';
import { scheduleMismatch, type ScheduledRequest } from '../../benchmarks/checker/schedule.ts';
import type { TraceRequest } from '../../benchmarks/checker/trace.ts';

const schedule: ScheduledRequest[] = [
  { seq: 0, method: 'GET', path: '/read', actor: null, due: '10', intent: null },
  { seq: 1, method: 'PUT', path: '/edit', actor: null, due: '20', intent: { value: true } },
];

const captured = (planned: ScheduledRequest, requestBody: string | null): TraceRequest => ({
  kind: 'request',
  phase: 'measured',
  cacheControl: 'no-store',
  seq: planned.seq,
  method: planned.method,
  path: planned.path,
  due: planned.due,
  actor: null,
  requestBody,
  start: planned.due,
  end: '30',
  status: 200,
  responseBody: '{}',
});

const [read, write] = schedule as [ScheduledRequest, ScheduledRequest];
const requests = [captured(read, null), captured(write, '{"value":true,"expectedRevision":0}')];

describe('arrival schedule', () => {
  it('accepts a capture of exactly the planned requests', () => {
    expect(scheduleMismatch(schedule, requests)).toBeUndefined();
  });

  it.each<[string, Partial<TraceRequest>]>([
    ['another path', { path: '/other' }],
    ['another identity', { actor: 'demo-admin-2' }],
    ['another due time', { due: '11' }],
    ['a start before it was due', { start: '9' }],
    ['another method', { method: 'PUT' }],
    ['a body on a read', { requestBody: '{}' }],
  ])('rejects a read with %s', (_name, change) => {
    const [first, second] = requests as [TraceRequest, TraceRequest];
    expect(scheduleMismatch(schedule, [{ ...first, ...change }, second])).toBeDefined();
  });

  const [first, second] = requests as [TraceRequest, TraceRequest];

  it.each<[string, unknown]>([
    ['that is not a list', { length: 2 }],
    ['of another length', [read]],
  ])('rejects a schedule %s', (_name, spoiled) => {
    expect(scheduleMismatch(spoiled, requests)).toMatch(/count/);
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['a number', 1],
    ['out of order', { ...read, seq: 1 }],
    ['without a due time', { ...read, due: undefined }],
    ['with a numeric due time', { ...read, due: 10 }],
    ['with a fractional due time', { ...read, due: '1.5' }],
    ['with another method', { ...read, method: 'DELETE' }],
    ['without a path', { ...read, path: undefined }],
  ])('rejects a planned slot that is %s', (_name, slot) => {
    expect(scheduleMismatch([slot, write], requests)).toMatch(/invalid planned slot/);
  });

  it('rejects a slot that no captured request answers', () => {
    expect(scheduleMismatch(schedule, [first, { ...second, seq: 7 }])).toMatch(/slot 1/);
  });

  it('rejects a read that was planned with an edit', () => {
    expect(scheduleMismatch([{ ...read, intent: {} }, write], requests)).toMatch(/GET body/);
  });

  it('compares the intent of every write that was built', () => {
    const unbuilt = { ...second, end: null, requestBody: null };
    expect(scheduleMismatch(schedule, [first, unbuilt])).toBeUndefined();
    const unanswered = { ...second, end: null, requestBody: '{"value":false}' };
    expect(scheduleMismatch(schedule, [first, unanswered])).toMatch(/intent/);
    expect(scheduleMismatch(schedule, [first, { ...second, requestBody: null }])).toMatch(
      /unreadable/,
    );
  });

  it('rejects a write that intended something else', () => {
    const changed = captured(write, '{"value":false,"expectedRevision":0}');
    expect(scheduleMismatch(schedule, [requests[0] as TraceRequest, changed])).toMatch(/intent/);
  });

  it('accepts a planned removal and compares its intent', () => {
    const removal: ScheduledRequest = {
      seq: 2,
      method: 'POST',
      path: '/edit/remove',
      actor: null,
      due: '25',
      intent: {},
    };
    const slots = [...schedule, removal];
    const sent = captured(removal, '{"expectedRevision":3}');
    expect(scheduleMismatch(slots, [...requests, sent])).toBeUndefined();
    const reasoned = captured(removal, '{"expectedRevision":3,"reason":"x"}');
    expect(scheduleMismatch(slots, [...requests, reasoned])).toMatch(/intent/);
    const asPut = { ...sent, method: 'PUT' as const };
    expect(scheduleMismatch(slots, [...requests, asPut])).toBeDefined();
  });

  it('rejects an unplanned extra request', () => {
    expect(
      scheduleMismatch(schedule, [...requests, captured({ ...read, seq: 2 }, null)]),
    ).toBeDefined();
  });
});
