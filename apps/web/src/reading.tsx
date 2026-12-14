/** Showing server data: loading, failed, or shown with a failed re-read above it. */
import { IDENTIFIER_MAX_LENGTH, IDENTIFIER_PATTERN } from '@solovis/shared';
import type { ReactNode } from 'react';
import type { ReadFailure } from './api/client';
import type { Read } from './api/use-read';
import { Failure, Loading } from './states';

const IDENTIFIER = new RegExp(IDENTIFIER_PATTERN);

/** An address bar can hold anything; only an identifier may go into an API path. */
export const isIdentifier = (text: string | undefined): text is string =>
  text !== undefined && text.length <= IDENTIFIER_MAX_LENGTH && IDENTIFIER.test(text);

const MISSING: Partial<Record<Extract<ReadFailure, { kind: 'error' }>['code'], string>> = {
  account_not_found: 'No such account.',
  plan_not_found: 'No such plan.',
  capability_not_found: 'No such capability.',
  storage_unavailable: 'Storage is unavailable.',
};

export function describeFailure(failure: ReadFailure): string {
  if (failure.kind !== 'error') return 'The server could not be reached.';
  return MISSING[failure.code] ?? `The server refused the request (${failure.code}).`;
}

export function Loaded<T>({
  read,
  what,
  children,
}: {
  readonly read: Read<T>;
  readonly what: string;
  readonly children: (data: T) => ReactNode;
}) {
  const { data, failure } = read;
  const retry = () => void read.reload();
  if (data === null) {
    if (failure === null) return <Loading what={what} />;
    return <Failure retry={retry}>{describeFailure(failure)}</Failure>;
  }
  // The data stays on screen, so that drafts in it are not lost.
  return (
    <>
      {failure === null ? null : (
        <Failure retry={retry}>
          Could not refresh {what}. {describeFailure(failure)} Showing what was read before.
        </Failure>
      )}
      {children(data)}
    </>
  );
}
