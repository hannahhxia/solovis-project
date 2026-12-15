// M4-T02: what counts as saved, refused or unknown (O16).
import { PlanListResponse } from '@solovis/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { read, REQUEST_TIMEOUT_MS, send, type Edit } from '../src/api/client';
import { fakeServer, refusal } from './server';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const PUT: Edit = {
  subject: 'plan',
  capabilityKey: 'portfolios.max',
  method: 'PUT',
  url: '/v1/plans/pro/grants/portfolios.max',
  body: { value: 5, expectedRevision: 1 },
  actor: 'demo-admin-1',
};
const REMOVE: Edit = {
  ...PUT,
  method: 'POST',
  url: `${PUT.url}/remove`,
  body: { expectedRevision: 1 },
};
const entry = { capabilityKey: 'portfolios.max', value: 5, revision: 2 };
const saved = { changed: true, entry, policyRevision: 2 };
const notCommitted = { outcome: 'not_committed' };

async function outcome(status: number, body: unknown, edit = PUT) {
  const server = fakeServer();
  const result = send(edit);
  server.last().answer(status, body);
  return result;
}

describe('an edit', () => {
  it('is sent once, with the body and the simulated actor', async () => {
    const server = fakeServer();
    const result = send(PUT);
    expect(server.last()).toMatchObject({
      method: 'PUT',
      redirect: 'error',
      url: PUT.url,
      headers: { 'content-type': 'application/json', 'x-acting-as': 'demo-admin-1' },
      body: PUT.body,
    });
    server.last().drop();
    await result;
    expect(server.sent).toHaveLength(1);
  });

  it('sends no actor header for none', async () => {
    const server = fakeServer();
    const result = send({ ...PUT, actor: null });
    expect(server.last().headers).not.toHaveProperty('x-acting-as');
    server.last().drop();
    await result;
  });

  it('is saved only by a complete success that matches it', async () => {
    expect(await outcome(200, saved)).toEqual({ kind: 'saved', ...saved });
    const removed = { changed: true, entry: null, policyRevision: 8 };
    expect(await outcome(200, removed, REMOVE)).toEqual({ kind: 'saved', ...removed });
  });

  it.each([
    ['a missing revision', 200, { changed: true, entry }],
    ['an extra field', 200, { ...saved, extra: 1 }],
    ['the wrong value', 200, { ...saved, entry: { ...entry, value: 777 } }],
    ['a mismatched policy revision', 200, { ...saved, policyRevision: 7 }],
    ['the old entry token', 200, { ...saved, entry: { ...entry, revision: 1 }, policyRevision: 1 }],
    ['another capability', 200, { ...saved, entry: { ...entry, capabilityKey: 'other' } }],
    ['a removal answered to a change', 200, { ...saved, entry: null }],
    ['a success under another status', 202, saved],
    ['a creation that changed nothing', 201, { ...saved, changed: false }],
    ['an unrecognized error', 500, { error: 'boom' }],
    ['a status that does not fit the code', 400, refusal('forbidden', notCommitted)],
    ['an unknown outcome', 503, refusal('storage_unavailable', { outcome: 'unknown' })],
    ['a failure with no outcome', 503, refusal('storage_unavailable')],
    ['a timeout that did not cancel', 408, refusal('request_timeout', { outcome: 'unknown' })],
  ])('is unknown after %s', async (_name, status, body) => {
    expect(await outcome(status, body)).toEqual({ kind: 'unknown' });
  });

  // Each of these differs from a good answer in one respect only.
  const at = (body: object, over: object = {}): Edit => ({ ...PUT, ...over, body });
  const revoke = at({ effect: 'revoke', expectedRevision: 1 }, { subject: 'account' });
  const create = at({ value: 5, expectedRevision: null });
  const revoked = { capabilityKey: 'portfolios.max', effect: 'revoke', revision: 2 };
  const unchanged = { changed: false, entry: { ...entry, revision: 1 }, policyRevision: 3 };

  it('takes a revocation and a change that was nothing', async () => {
    const body = { changed: true, entry: revoked, policyRevision: 2 };
    expect(await outcome(200, body, revoke)).toEqual({ kind: 'saved', ...body });
    expect(await outcome(200, unchanged)).toEqual({ kind: 'saved', ...unchanged });
  });

  it.each([
    [
      'another effect',
      200,
      { changed: true, entry: { ...revoked, effect: 'grant', value: 5 }, policyRevision: 2 },
      revoke,
    ],
    ['200 to a creation', 200, saved, create],
    ['201 to an update', 201, saved, PUT],
    ['a change that was nothing, at a new revision', 200, { ...unchanged, entry }, PUT],
    [
      'a change that was nothing, before its own entry',
      200,
      { ...unchanged, policyRevision: 0 },
      PUT,
    ],
    [
      'a removal at a revision no newer than its entry',
      200,
      { changed: true, entry: null, policyRevision: 1 },
      REMOVE,
    ],
    [
      'a removal that named no revision',
      200,
      { changed: true, entry: null, policyRevision: 8 },
      at({}, REMOVE),
    ],
    ['a change that named no revision', 200, saved, at({ value: 5 })],
  ])('is unknown after %s', async (_name, status, body, edit) => {
    expect(await outcome(status, body, edit)).toEqual({ kind: 'unknown' });
  });

  it('does not show another capability’s entry as the conflicting one', async () => {
    const currentEntry = { ...entry, capabilityKey: 'other' };
    const body = refusal('revision_conflict', { ...notCommitted, currentEntry });
    expect(await outcome(409, body)).toEqual({ kind: 'unknown' });
  });

  it('takes 201 as the answer to a creation', async () => {
    expect(
      await outcome(201, saved, { ...PUT, body: { value: 5, expectedRevision: null } }),
    ).toEqual({ kind: 'saved', ...saved });
  });

  it.each([
    ['nothing', 200, {}],
    ['a change to nothing', 200, { changed: false, entry: null, policyRevision: 8 }],
    ['an entry', 200, saved],
    ['201', 201, { changed: true, entry: null, policyRevision: 8 }],
  ])('leaves a removal unknown when answered with %s', async (_name, status, body) => {
    expect(await outcome(status, body, REMOVE)).toEqual({ kind: 'unknown' });
  });

  it('gives up after five seconds, even once an answer has started', async () => {
    expect(REQUEST_TIMEOUT_MS).toBe(5_000);
    vi.useFakeTimers();
    const server = fakeServer();
    const result = send(PUT);
    server.last().stall(200);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(await result).toEqual({ kind: 'unknown' });
  });

  it('is unknown after a dropped connection, an unreadable body or the time limit', async () => {
    const server = fakeServer();
    const dropped = send(PUT);
    server.last().drop();
    expect(await dropped).toEqual({ kind: 'unknown' });
    const garbled = send(PUT);
    server.last().garble(200);
    expect(await garbled).toEqual({ kind: 'unknown' });

    vi.useFakeTimers();
    const slow = send(PUT);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(server.last().aborted()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await slow).toEqual({ kind: 'unknown' });
    expect(server.sent).toHaveLength(3);
  });

  it('reports a conflict with the current entry, or its absence', async () => {
    const details = { ...notCommitted, currentEntry: entry };
    expect(await outcome(409, refusal('revision_conflict', details))).toEqual({
      kind: 'conflict',
      current: entry,
    });
    expect(await outcome(409, refusal('already_exists', details))).toMatchObject({
      kind: 'conflict',
    });
    const gone = { ...notCommitted, currentEntry: null };
    expect(await outcome(409, refusal('revision_conflict', gone))).toEqual({
      kind: 'conflict',
      current: null,
    });
  });

  it('reports a confirmed rejection with its issues', async () => {
    const issues = [{ path: '/body/value', message: 'does not fit' }];
    const body = refusal('validation_failed', { ...notCommitted, issues });
    expect(await outcome(400, body)).toEqual({
      kind: 'rejected',
      code: 'validation_failed',
      issues,
    });
    expect(await outcome(503, refusal('storage_unavailable', notCommitted))).toMatchObject({
      kind: 'rejected',
      code: 'storage_unavailable',
    });
  });
});

describe('a read', () => {
  const plans = { items: [{ id: 'pro', name: 'Pro', description: null }] };

  async function answered(status: number, body: unknown) {
    const server = fakeServer();
    const result = read('/v1/plans', PlanListResponse);
    server.last().answer(status, body);
    return result;
  }

  it('returns only data that matches the contract', async () => {
    expect(await answered(200, plans)).toEqual({ ok: true, data: plans });
    for (const body of [{ items: [{ id: 'pro' }] }, {}, null]) {
      expect(await answered(200, body)).toEqual({ ok: false, failure: { kind: 'unavailable' } });
    }
  });

  it('takes data only from a 200', async () => {
    for (const status of [201, 500]) {
      expect(await answered(status, plans)).toMatchObject({ failure: { kind: 'unavailable' } });
    }
  });

  it('names a known error, and nothing else', async () => {
    expect(await answered(404, refusal('plan_not_found'))).toEqual({
      ok: false,
      failure: { kind: 'error', code: 'plan_not_found' },
    });
    expect(await answered(500, refusal('plan_not_found'))).toMatchObject({
      failure: { kind: 'unavailable' },
    });
  });

  it('says when the caller gave up', async () => {
    fakeServer();
    const controller = new AbortController();
    const result = read('/v1/plans', PlanListResponse, controller.signal);
    controller.abort();
    expect(await result).toEqual({ ok: false, failure: { kind: 'aborted' } });
  });
});
