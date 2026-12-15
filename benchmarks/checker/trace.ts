/**
 * Trace schema v2, written by capture (`benchmarks/load`) and read by the
 * checker (D18 O23, O26; the working decision log before commit 0c49701). JSON Lines:
 * one header, then one initial record, then one record per request in any
 * order, then one final record.
 *
 * `start` and `end` are `process.hrtime.bigint()` nanoseconds, as decimal
 * strings, all taken in one harness process, writer included. Bodies are the
 * exact text sent and received, so that no number is rounded on the way.
 */
export const TRACE_VERSION = 2;
export const TRACE_CLOCK = { source: 'process.hrtime.bigint', unit: 'ns' } as const;

export interface TraceHeader {
  readonly kind: 'header';
  readonly version: typeof TRACE_VERSION;
  readonly clock: typeof TRACE_CLOCK;
  readonly profile: string;
  readonly manifestSha256: string;
}

/** Warm-up reads are drained before the measured window starts, with no writes (O25). */
export type TracePhase = 'warmup' | 'measured';

/** Why a request has no usable response. */
export type TraceFailure = 'queue-full' | 'deadline' | 'transport' | 'malformed';

export interface TraceRequest {
  readonly kind: 'request';
  /** Unique within the trace, across both phases. */
  readonly seq: number;
  readonly phase: TracePhase;
  /** `POST` removes an entry, on its `/remove` path. */
  readonly method: 'GET' | 'PUT' | 'POST';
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
  /** Monotonic event order for captures with nanosecond ties. */
  readonly startEvent?: number;
  readonly endEvent?: number;
  readonly status: number | null;
  readonly responseBody: string | null;
  /** The `Cache-Control` response header, or `null`. */
  readonly cacheControl: string | null;
  /** Present only when there is no usable response. */
  readonly failure?: TraceFailure;
}

export interface TraceHistoryRow {
  readonly id: number;
  /** The stored commit time, which the API must report unchanged. */
  readonly at: string;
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

/** The database, read directly and read-only before the first request. */
export interface TraceInitial {
  readonly kind: 'initial';
  /** Rows in the history table, 0 for a fresh database. */
  readonly historyCount: number;
  /** Every current policy row. */
  readonly current: readonly TraceCurrentRow[];
}

export interface TraceWindow {
  readonly start: string;
  readonly end: string;
}

/**
 * The quiescent database, read directly and read-only after the last request,
 * and the same history as the API reports it.
 */
export interface TraceFinal {
  readonly kind: 'final';
  /** All history, ascending by ID. */
  readonly history: readonly TraceHistoryRow[];
  readonly current: readonly TraceCurrentRow[];
  /**
   * The exact bodies of every `GET /v1/history?limit=100` page read after the
   * last request, in the order fetched (newest first).
   */
  readonly apiHistory: readonly string[];
  /** The measured window. */
  readonly window: TraceWindow;
  /**
   * Requests dispatched, counted at dispatch rather than from the records
   * written. Without it a dropped read record cannot be detected, so the
   * checker treats a trace that omits it as invalid evidence.
   */
  readonly requestCount?: number;
}

export type TraceRecord = TraceHeader | TraceInitial | TraceRequest | TraceFinal;
