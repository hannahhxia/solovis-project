/**
 * Shutdown with a deadline (O18). Synchronous SQLite work cannot be preempted;
 * a supervisor has to end a process stuck in it.
 */
export interface ShutdownOptions {
  /** Stops accepting, drains, then closes the database. */
  readonly close: () => PromiseLike<unknown>;
  readonly timeoutMs: number;
  /** The deadline passed or closing failed. */
  readonly failed: (reason: 'timed_out' | 'close_failed') => void;
}

/** Returns the signal handler. Further signals are ignored. */
export function createShutdown({ close, timeoutMs, failed }: ShutdownOptions): () => void {
  let closing = false;
  return () => {
    if (closing) return;
    closing = true;
    const deadline = setTimeout(() => {
      failed('timed_out');
    }, timeoutMs);
    deadline.unref();
    close().then(
      () => {
        clearTimeout(deadline);
      },
      () => {
        failed('close_failed');
      },
    );
  };
}
