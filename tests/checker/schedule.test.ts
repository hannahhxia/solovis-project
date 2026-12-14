import { describe, expect, it } from 'vitest';
import { scheduleMismatch, type ScheduledRequest } from '../../benchmarks/checker/schedule.ts';
import type { TraceRequest } from '../../benchmarks/checker/trace.ts';

const schedule: ScheduledRequest[] = [
  { seq: 0, method: 'GET', path: '/read', due: '10', intent: null },
  { seq: 1, method: 'PUT', path: '/edit', due: '20', intent: { value: true } },
];

const captured = (planned: ScheduledRequest, requestBody: string | null): TraceRequest => ({
  kind: 'request',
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
    ['another due time', { due: '11' }],
    ['a start before it was due', { start: '9' }],
    ['another method', { method: 'PUT' }],
    ['a body on a read', { requestBody: '{}' }],
  ])('rejects a read with %s', (_name, change) => {
    const [first, second] = requests as [TraceRequest, TraceRequest];
    expect(scheduleMismatch(schedule, [{ ...first, ...change }, second])).toBeDefined();
  });

  it('rejects a write that intended something else', () => {
    const changed = captured(write, '{"value":false,"expectedRevision":0}');
    expect(scheduleMismatch(schedule, [requests[0] as TraceRequest, changed])).toMatch(/intent/);
  });

  it('rejects an unplanned extra request', () => {
    expect(
      scheduleMismatch(schedule, [...requests, captured({ ...read, seq: 2 }, null)]),
    ).toBeDefined();
  });
});
