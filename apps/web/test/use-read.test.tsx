// @vitest-environment jsdom
// M4-T02: late and failed reads do not replace what is wanted (O13).
import './dom';
import { PlanDetailResponse, paths } from '@solovis/shared';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useRead } from '../src/api/use-read';
import { fakeServer, refusal } from './server';

const plan = (id: string) => ({ id, name: id, grants: [] });

const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });

function reading(options?: { honourAbort: boolean }) {
  const server = fakeServer(options);
  const hook = renderHook(({ id }) => useRead(paths.plan(id), PlanDetailResponse), {
    initialProps: { id: 'pro' },
  });
  return { server, ...hook };
}

describe('a page read', () => {
  it('ignores a late answer for an earlier selection, even if abort does nothing', async () => {
    const { server, result, rerender } = reading({ honourAbort: false });
    rerender({ id: 'enterprise' });
    const [first, second] = server.sent;
    expect(first?.aborted()).toBe(true);
    second?.answer(200, plan('enterprise'));
    await settle();
    first?.answer(200, plan('pro'));
    await settle();
    expect(result.current.data).toEqual(plan('enterprise'));
  });

  it('never shows one selection’s data under another', async () => {
    const { server, result, rerender } = reading();
    server.last().answer(200, plan('pro'));
    await settle();
    rerender({ id: 'enterprise' });
    expect(result.current).toMatchObject({ data: null, loading: true, failure: null });
  });

  it('keeps the last good data when a reload fails', async () => {
    const { server, result } = reading();
    server.last().answer(200, plan('pro'));
    await settle();
    act(() => {
      void result.current.reload();
    });
    server.last().answer(503, refusal('storage_unavailable'));
    await settle();
    expect(result.current).toMatchObject({
      data: plan('pro'),
      failure: { kind: 'error', code: 'storage_unavailable' },
      loading: false,
    });
  });

  it('gives every caller the newest answer when reloads overlap', async () => {
    const { server, result } = reading({ honourAbort: false });
    server.last().answer(200, plan('pro'));
    await settle();
    let first: unknown;
    let second: unknown;
    act(() => {
      void result.current.reload().then((value) => (first = value));
      void result.current.reload().then((value) => (second = value));
    });
    const [, older, newer] = server.sent;
    older?.answer(200, plan('old'));
    await settle();
    expect(first).toBeUndefined();
    newer?.answer(200, plan('new'));
    await settle();
    expect([first, second]).toEqual([
      { ok: true, data: plan('new') },
      { ok: true, data: plan('new') },
    ]);
  });
});
