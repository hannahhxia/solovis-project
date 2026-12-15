/** Every part of the server's answer, in words (R5, O13). */
import type { EvaluationResponse } from '@solovis/shared';

const inWords = (value: true | number | string) => (value === true ? 'Granted' : String(value));

/** Why the value is what it is, in one sentence. */
function decidedBy({ explanation, allowed }: EvaluationResponse): string {
  switch (explanation.source) {
    case 'plan':
      return 'Given by the plan’s grant.';
    case 'override':
      return allowed ? 'Set by the account’s override.' : 'Revoked by the account’s override.';
    case 'default':
      return 'Nothing grants it, so it is denied by default.';
  }
}

export function Explanation({
  result,
  stale,
}: {
  readonly result: EvaluationResponse;
  readonly stale: boolean;
}) {
  const { plan, override } = result.explanation;
  const rows: readonly (readonly [string, string])[] = [
    ['Plan', plan.id],
    ['Plan grant', plan.grant === null ? 'None' : inWords(plan.grant.value)],
    [
      'Account override',
      override === null
        ? 'None'
        : override.effect === 'revoke'
          ? 'Revoke'
          : `Grant ${inWords(override.value)}`,
    ],
    ['Policy revision', String(result.policyRevision)],
  ];
  const tone = result.allowed ? 'bg-green-100 text-green-900' : 'bg-slate-200 text-slate-800';
  return (
    <section
      aria-label="Result"
      className={`rounded-lg border-2 p-3 ${
        stale
          ? 'border-amber-700 bg-amber-50'
          : result.allowed
            ? 'border-green-700 bg-white'
            : 'border-slate-400 bg-white'
      }`}
    >
      {stale ? (
        <p role="alert" className="font-semibold">
          Out of date: policy has changed since this check. Check again.
        </p>
      ) : null}
      <p className={`inline-block rounded-full px-3 py-0.5 font-semibold ${tone}`}>
        {stale ? 'Was: ' : ''}
        {result.allowed ? 'Allowed' : 'Denied'}
      </p>
      <p className="mt-3 text-sm text-slate-600">
        {stale ? 'Value when checked' : 'Resolved value'}
      </p>
      <p className="text-4xl font-bold wrap-anywhere">
        {result.value === null ? 'No access' : inWords(result.value)}
      </p>
      <p>{decidedBy(result)}</p>
      <p className="text-sm text-slate-600">
        {result.accountId}, {result.capability}
      </p>
      <dl className="mt-3 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-slate-200 pt-2 text-sm">
        {rows.map(([term, detail]) => (
          <div key={term} className="contents">
            <dt className="text-slate-600">{term}</dt>
            <dd className="min-w-0 wrap-anywhere">{detail}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-sm text-slate-600">
        Result at the time you checked. Check again to see later changes.
      </p>
    </section>
  );
}
