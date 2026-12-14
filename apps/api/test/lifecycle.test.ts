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
  const report = vi.fn<(reason: string) => void>();
  const exit = vi.fn<(code: number) => void>();
  const closing = vi.fn(close);
  const stop = createShutdown({ close: closing, timeoutMs: 10_000, report, exit });
  return { report, exit, closing, stop };
}

describe('shutdown', () => {
  it('closes once, however many signals arrive, and does not then time out', async () => {
    const s = shutdown(() => Promise.resolve());
    s.stop();
    s.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.closing).toHaveBeenCalledTimes(1);
    expect(s.exit).not.toHaveBeenCalled();
  });

  it('fails at the deadline when work never drains', async () => {
    const s = shutdown(() => new Promise<void>(() => undefined));
    s.stop();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(s.exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect([s.report.mock.calls, s.exit.mock.calls]).toEqual([[['timed_out']], [[1]]]);
  });

  it('reports a close that fails', async () => {
    const s = shutdown(() => Promise.reject(new Error('boom')));
    s.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect([s.report.mock.calls[0], s.exit.mock.calls[0]]).toEqual([['close_failed'], [1]]);
  });
});
