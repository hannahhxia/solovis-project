/**
 * Shutdown with a deadline (O18). Synchronous SQLite work cannot be preempted;
 * a supervisor has to end a process stuck in it.
 */
export interface ShutdownOptions {
  /** Stops accepting, drains, then closes the database. */
  readonly close: () => PromiseLike<unknown>;
  readonly timeoutMs: number;
  /** The deadline passed or closing failed. */
  readonly report: (reason: 'timed_out' | 'close_failed') => void;
  /** Ends the process; called only on failure, always with a nonzero code. */
  readonly exit: (code: number) => void;
}

/** Returns the signal handler. Further signals are ignored. */
export function createShutdown({ close, timeoutMs, report, exit }: ShutdownOptions): () => void {
  let closing = false;
  const fail = (reason: 'timed_out' | 'close_failed') => {
    report(reason);
    exit(1);
  };
  return () => {
    if (closing) return;
    closing = true;
    const deadline = setTimeout(() => {
      fail('timed_out');
    }, timeoutMs);
    deadline.unref();
    close().then(
      () => {
        clearTimeout(deadline);
      },
      () => {
        fail('close_failed');
      },
    );
  };
}
