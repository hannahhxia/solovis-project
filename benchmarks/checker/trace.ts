/**
 * Trace schema v1, written by capture (`benchmarks/load`) and read by the
 * checker (D18 O23, O26). JSON Lines: one header, then one record per request
 * in any order, then one final record.
 *
 * `start` and `end` are `process.hrtime.bigint()` nanoseconds, as decimal
 * strings, all taken in one harness process, writer included. Bodies are the
 * exact text sent and received, so that no number is rounded on the way.
 */
export const TRACE_VERSION = 1;
export const TRACE_CLOCK = { source: 'process.hrtime.bigint', unit: 'ns' } as const;

export interface TraceHeader {
  readonly kind: 'header';
  readonly version: typeof TRACE_VERSION;
  readonly clock: typeof TRACE_CLOCK;
  readonly profile: string;
  readonly manifestSha256: string;
}

export interface TraceRequest {
  readonly kind: 'request';
  /** Unique within the trace. */
  readonly seq: number;
  readonly method: 'GET' | 'PUT';
  /** Path and query as sent. */
  readonly path: string;
  /** The `X-Acting-As` value sent, or `null`. */
  readonly actor: string | null;
  readonly requestBody: string | null;
  /** When it was scheduled to be sent (O25). The checker does not use it. */
  readonly due?: string;
  /** Just before the request was handed to the HTTP client. */
  readonly start: string;
  /** After the whole response was received; `null` if none was. */
  readonly end: string | null;
  readonly status: number | null;
  readonly responseBody: string | null;
}

export interface TraceHistoryRow {
  readonly id: number;
  readonly subjectKind: 'plan' | 'account';
  readonly subjectId: string;
  readonly capabilityKey: string;
  readonly actor: string | null;
  readonly operation: 'create' | 'update' | 'delete';
  /** Stored JSON text, `null` for absent. */
  readonly before: string | null;
  readonly after: string | null;
  readonly reason: string | null;
}

/** A current policy row; `effect` is `null` for a plan grant. */
export interface TraceCurrentRow {
  readonly subjectKind: 'plan' | 'account';
  readonly subjectId: string;
  readonly capabilityKey: string;
  readonly effect: 'grant' | 'revoke' | null;
  /** Stored JSON text; `null` for a revoke. */
  readonly value: string | null;
  readonly revision: number;
}

/**
 * The quiescent database, read directly and read-only after the last request.
 * It corroborates the trace until the history API exists (M3).
 */
export interface TraceFinal {
  readonly kind: 'final';
  /** All history, ascending by ID. */
  readonly history: readonly TraceHistoryRow[];
  readonly current: readonly TraceCurrentRow[];
  /**
   * Requests dispatched, counted at dispatch rather than from the records
   * written. Without it a dropped read record cannot be detected, so the
   * checker treats a trace that omits it as invalid evidence.
   */
  readonly requestCount?: number;
}

export type TraceRecord = TraceHeader | TraceRequest | TraceFinal;
