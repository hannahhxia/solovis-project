/**
 * The only code that talks to the API (O13, O16). A response counts only if its
 * status and whole body match the shared contract; nothing is retried.
 */
import {
  ACTING_AS_HEADER,
  ERROR_STATUS,
  OverrideMutationErrorResponse,
  OverrideMutationResponse,
  PlanGrantMutationErrorResponse,
  PlanGrantMutationResponse,
  ReadErrorResponse,
  RemoveMutationResponse,
  type GrantEntry,
  type OverrideEntry,
  type ValidationIssue,
} from '@solovis/shared';
import type { Static, TSchema } from 'typebox';
import { Check } from 'typebox/value';

export const REQUEST_TIMEOUT_MS = 5_000;

export type ReadFailure =
  | { readonly kind: 'error'; readonly code: keyof typeof ERROR_STATUS }
  /** No answer, a timeout, or one that does not match the contract. */
  | { readonly kind: 'unavailable' }
  /** The caller gave up; nothing should be shown. */
  | { readonly kind: 'aborted' };

export type ReadResult<T> =
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly failure: ReadFailure };

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

/** `null` when there is no complete JSON response in time. */
async function exchange(url: string, init: RequestInit, signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => {
    controller.abort();
  };
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  signal?.addEventListener('abort', abort);
  if (signal?.aborted === true) abort();
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const body: unknown = await response.json();
    return { status: response.status, body } satisfies Reply;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export async function read<S extends TSchema>(
  url: string,
  schema: S,
  signal?: AbortSignal,
): Promise<ReadResult<Static<S>>> {
  const reply = await exchange(url, {}, signal);
  if (signal?.aborted === true) return { ok: false, failure: { kind: 'aborted' } };
  if (reply?.status === 200 && Check(schema, reply.body)) return { ok: true, data: reply.body };
  if (reply !== null && Check(ReadErrorResponse, reply.body)) {
    const { code } = reply.body.error;
    if (ERROR_STATUS[code] === reply.status) return { ok: false, failure: { kind: 'error', code } };
  }
  return { ok: false, failure: { kind: 'unavailable' } };
}

export type Entry = GrantEntry | OverrideEntry;

export interface Edit {
  readonly subject: 'plan' | 'account';
  readonly capabilityKey: string;
  readonly method: 'PUT' | 'POST';
  readonly url: string;
  /** A `PutRequest` or `RemoveRequest`; the server validates it. */
  readonly body: object;
  readonly actor: string | null;
}

export type EditResult =
  | {
      readonly kind: 'saved';
      readonly changed: boolean;
      /** `null` after a removal. */
      readonly entry: Entry | null;
      readonly policyRevision: number;
    }
  /** Someone else's state is in the way; nothing was written. */
  | { readonly kind: 'conflict'; readonly current: Entry | null }
  /** The server says nothing was written. */
  | {
      readonly kind: 'rejected';
      readonly code: keyof typeof ERROR_STATUS;
      readonly issues: readonly ValidationIssue[];
    }
  /** It may or may not have been written. */
  | { readonly kind: 'unknown' };

const UNKNOWN: EditResult = { kind: 'unknown' };

/** 200 for an update, removal or no-op; 201 only for a change that created (D14). */
function savedIn(edit: Edit, { status, body }: Reply): EditResult {
  const token = 'expectedRevision' in edit.body ? edit.body.expectedRevision : undefined;
  if (token !== null && typeof token !== 'number') return UNKNOWN;
  if (edit.method === 'POST') {
    return status === 200 &&
      typeof token === 'number' &&
      Check(RemoveMutationResponse, body) &&
      body.policyRevision > token
      ? { kind: 'saved', ...body }
      : UNKNOWN;
  }
  const schema = edit.subject === 'plan' ? PlanGrantMutationResponse : OverrideMutationResponse;
  if (!Check(schema, body) || body.entry.capabilityKey !== edit.capabilityKey) return UNKNOWN;
  const effect = 'effect' in edit.body ? edit.body.effect : undefined;
  const entryEffect = 'effect' in body.entry ? body.entry.effect : undefined;
  const value = 'value' in edit.body ? edit.body.value : undefined;
  const entryValue = 'value' in body.entry ? body.entry.value : undefined;
  if (effect !== entryEffect || value !== entryValue || status !== (token === null ? 201 : 200)) {
    return UNKNOWN;
  }
  const revision = body.entry.revision;
  const validRevision = body.changed
    ? revision > (token ?? 0) && revision === body.policyRevision
    : token !== null && revision === token && body.policyRevision >= token;
  return validRevision ? { kind: 'saved', ...body } : UNKNOWN;
}

function refusalIn(edit: Edit, reply: Reply): EditResult {
  const schema =
    edit.subject === 'plan' ? PlanGrantMutationErrorResponse : OverrideMutationErrorResponse;
  if (!Check(schema, reply.body)) return UNKNOWN;
  const { error } = reply.body;
  if (ERROR_STATUS[error.code] !== reply.status || error.details.outcome !== 'not_committed') {
    return UNKNOWN;
  }
  if (error.code === 'already_exists' || error.code === 'revision_conflict') {
    const current = error.details.currentEntry;
    if (current !== null && current.capabilityKey !== edit.capabilityKey) return UNKNOWN;
    return { kind: 'conflict', current };
  }
  const issues = error.code === 'validation_failed' ? error.details.issues : [];
  return { kind: 'rejected', code: error.code, issues };
}

/** Sends one edit, once. It is never aborted by the page: only by the time limit. */
export async function send(edit: Edit): Promise<EditResult> {
  const reply = await exchange(edit.url, {
    method: edit.method,
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      ...(edit.actor === null ? {} : { [ACTING_AS_HEADER]: edit.actor }),
    },
    body: JSON.stringify(edit.body),
  });
  if (reply === null) return UNKNOWN;
  return reply.status < 300 ? savedIn(edit, reply) : refusalIn(edit, reply);
}
