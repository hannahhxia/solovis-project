// @vitest-environment jsdom
// M4-T02: late and failed reads do not replace what is wanted (O13).
import './dom';
import { PlanDetailResponse, paths } from '@solovis/shared';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useRead } from '../src/api/use-read';
import { fakeServer, refusal } from './server';

const plan = (id: string) => ({ id, name: id, description: null, grants: [] });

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

  it('ignores a reload asked for by a selection that has been left', async () => {
    const { server, result, rerender } = reading();
    server.last().answer(200, plan('pro'));
    await settle();
    const reloadPro = result.current.reload;
    rerender({ id: 'enterprise' });
    let late: unknown;
    await act(async () => {
      late = await reloadPro();
    });
    expect(late).toEqual({ ok: false, failure: { kind: 'aborted' } });
    expect(server.sent).toHaveLength(2);
    server.last().answer(200, plan('enterprise'));
    await settle();
    expect(result.current.data).toEqual(plan('enterprise'));
    await act(async () => {
      await reloadPro();
    });
    expect(result.current.loading).toBe(false);
  });

  it('counts only good answers, so that equal data can be told apart', async () => {
    const { server, result } = reading();
    expect(result.current.version).toBe(0);
    server.last().answer(200, plan('pro'));
    await settle();
    const first = result.current.version;
    act(() => {
      void result.current.reload();
    });
    server.last().answer(503, refusal('storage_unavailable'));
    await settle();
    expect(result.current.version).toBe(first);
    act(() => {
      void result.current.reload();
    });
    server.last().answer(200, plan('pro'));
    await settle();
    expect(result.current.version).toBeGreaterThan(first);
  });

  it('reads nothing once the page is gone, and aborts what it was reading', async () => {
    const { server, result, unmount } = reading();
    const { reload } = result.current;
    unmount();
    expect(server.last().aborted()).toBe(true);
    await reload();
    expect(server.sent).toHaveLength(1);
  });

  it('starts from nothing on returning to an address', async () => {
    const { server, result, rerender } = reading();
    server.last().answer(200, plan('pro'));
    await settle();
    rerender({ id: 'enterprise' });
    rerender({ id: 'pro' });
    expect(result.current).toMatchObject({ data: null, loading: true });
  });

  it('aborts the read it replaces, and says it is loading', async () => {
    const { server, result } = reading();
    server.last().answer(200, plan('pro'));
    await settle();
    act(() => {
      void result.current.reload();
    });
    expect(result.current).toMatchObject({ data: plan('pro'), loading: true });
    const second = server.last();
    act(() => {
      void result.current.reload();
    });
    expect(second.aborted()).toBe(true);
  });

  it('reads the same address again when asked to by a changed number', async () => {
    const server = fakeServer();
    const { result, rerender } = renderHook(
      ({ again }) => useRead(paths.plan('pro'), PlanDetailResponse, again),
      { initialProps: { again: 0 } },
    );
    server.last().answer(200, plan('pro'));
    await settle();
    rerender({ again: 0 });
    expect(server.sent).toHaveLength(1);
    rerender({ again: 1 });
    expect(server.sent).toHaveLength(2);
    expect(result.current.data).toEqual(plan('pro'));
    let answered: unknown;
    act(() => {
      void result.current.reload().then((value) => (answered = value));
    });
    rerender({ again: 2 });
    server.last().answer(200, plan('newest'));
    await settle();
    expect(answered).toEqual({ ok: true, data: plan('newest') });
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
