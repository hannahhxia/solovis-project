/** The plans, each linking to its grants (M4-T03). */
import { PlanListResponse, paths } from '@solovis/shared';
import { Link } from 'react-router';
import { useRead } from '../api/use-read';
import { Loaded } from '../reading';
import { Empty } from '../states';

export function PlansPage() {
  const plans = useRead(paths.plans(), PlanListResponse);
  return (
    <>
      <h1 className="text-xl font-semibold">Plans</h1>
      <Loaded read={plans} what="plans">
        {({ items }) =>
          items.length === 0 ? (
            <Empty>There are no plans.</Empty>
          ) : (
            <ul className="space-y-2">
              {items.map((plan) => (
                <li
                  key={plan.id}
                  className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm"
                >
                  <Link className="font-semibold text-blue-800 underline" to={`/plans/${plan.id}`}>
                    {plan.name}
                  </Link>{' '}
                  <span className="text-sm text-slate-600">{plan.id}</span>
                  {plan.description === null ? null : (
                    <p className="mt-1 text-slate-700">{plan.description}</p>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </>
  );
}
