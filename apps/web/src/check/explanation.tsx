/** Every part of the server's answer, in words (R5, O13). */
import type { EvaluationResponse } from '@solovis/shared';

const DECIDED_BY = {
  plan: 'The plan’s grant',
  override: 'The account’s override',
  default: 'Nothing grants it, so it is denied by default',
} as const;

const inWords = (value: true | number | string) => (value === true ? 'Granted' : String(value));

export function Explanation({
  result,
  stale,
}: {
  readonly result: EvaluationResponse;
  readonly stale: boolean;
}) {
  const { plan, override, source } = result.explanation;
  const rows: readonly (readonly [string, string])[] = [
    ['Value', result.value === null ? 'None' : inWords(result.value)],
    ['Decided by', DECIDED_BY[source]],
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
      <p className="text-lg font-semibold">
        {stale ? 'Was: ' : ''}
        {result.allowed ? 'Allowed' : 'Denied'}
      </p>
      <p className="text-sm text-slate-600">
        {result.accountId}, {result.capability}
      </p>
      <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {rows.map(([term, detail]) => (
          <div key={term} className="contents">
            <dt className="text-slate-600">{term}</dt>
            <dd>{detail}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-sm text-slate-600">
        Result at the time you checked. Check again to see later changes.
      </p>
    </section>
  );
}
