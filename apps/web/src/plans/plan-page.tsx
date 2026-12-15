/** One plan: every capability with its grant or absence, editable (M4-T03). */
import { CapabilityListResponse, PlanDetailResponse, paths } from '@solovis/shared';
import type { ReactNode } from 'react';
import { useParams } from 'react-router';
import { useRead } from '../api/use-read';
import { EntryEditor } from '../editing/entry-editor';
import { refreshFrom } from '../editing/refresh';
import { HistoryPanel } from '../history/history-panel';
import { usePolicyChanges } from '../policy-changes';
import { isIdentifier, Loaded } from '../reading';
import { Failure } from '../states';

export function PlanPage() {
  const { planId } = useParams();
  if (isIdentifier(planId)) return <Grants planId={planId} />;
  return (
    <>
      <Title>Plan</Title>
      <Failure>No such plan.</Failure>
    </>
  );
}

function Title({ children }: { readonly children: ReactNode }) {
  return <h1 className="text-xl font-semibold">{children}</h1>;
}

function Grants({ planId }: { readonly planId: string }) {
  // A save left in flight by an earlier visit may land while this page is shown.
  const { count } = usePolicyChanges();
  const plan = useRead(paths.plan(planId), PlanDetailResponse, count);
  const capabilities = useRead(paths.capabilities(), CapabilityListResponse);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-2">
        <Title>{plan.data === null ? `Plan ${planId}` : `${plan.data.name} plan`}</Title>
        <span className="text-sm text-slate-600">{planId}</span>
      </div>
      {plan.data === null || plan.data.description === null ? null : (
        <p className="text-slate-700">{plan.data.description}</p>
      )}
      <Loaded read={plan} what="the plan">
        {(detail) => (
          <>
            <Loaded read={capabilities} what="capabilities">
              {({ items }) => (
                <div className="grid items-start gap-3 sm:grid-cols-2">
                  {items.map((capability) => (
                    <EntryEditor
                      key={capability.key}
                      capability={capability}
                      target={{ kind: 'plan', id: planId }}
                      entry={detail.grants.find((g) => g.capabilityKey === capability.key) ?? null}
                      version={plan.version}
                      refresh={refreshFrom(plan.reload, (fresh) =>
                        fresh.grants.find((g) => g.capabilityKey === capability.key),
                      )}
                    />
                  ))}
                </div>
              )}
            </Loaded>
            <HistoryPanel subject={{ kind: 'plan', id: planId }} refreshKey={count} />
          </>
        )}
      </Loaded>
    </>
  );
}
