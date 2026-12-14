/** Shared page states, each with text a screen reader announces. */
import type { ReactNode } from 'react';

export function Loading({ what }: { readonly what: string }) {
  return (
    <p role="status" className="text-slate-600">
      Loading {what}…
    </p>
  );
}

export function Empty({ children }: { readonly children: ReactNode }) {
  return <p className="text-slate-600">{children}</p>;
}

/** A failure to read. Retrying a read is safe; edits are never retried. */
export function Failure({
  children,
  retry,
}: {
  readonly children: ReactNode;
  readonly retry?: () => void;
}) {
  return (
    <div role="alert" className="rounded border border-red-700 bg-red-50 p-3 text-red-900">
      <p>{children}</p>
      {retry === undefined ? null : (
        <button
          type="button"
          className="mt-2 rounded border border-red-700 px-3 py-1"
          onClick={retry}
        >
          Try again
        </button>
      )}
    </div>
  );
}
