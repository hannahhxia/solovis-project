// M3-T04: shutdown drains once, and gives up at its deadline (O18).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShutdown } from '../src/lifecycle.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function shutdown(close: () => Promise<void>) {
  const failed = vi.fn<(reason: string) => void>();
  const closing = vi.fn(close);
  return { failed, closing, stop: createShutdown({ close: closing, timeoutMs: 10_000, failed }) };
}

describe('shutdown', () => {
  it('closes once, however many signals arrive, and does not then time out', async () => {
    const s = shutdown(() => Promise.resolve());
    s.stop();
    s.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.closing).toHaveBeenCalledTimes(1);
    expect(s.failed).not.toHaveBeenCalled();
  });

  it('fails at the deadline when work never drains', async () => {
    const s = shutdown(() => new Promise<void>(() => undefined));
    s.stop();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(s.failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(s.failed.mock.calls).toEqual([['timed_out']]);
  });

  it('reports a close that fails', async () => {
    const s = shutdown(() => Promise.reject(new Error('boom')));
    s.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.failed.mock.calls[0]).toEqual(['close_failed']);
  });
});
