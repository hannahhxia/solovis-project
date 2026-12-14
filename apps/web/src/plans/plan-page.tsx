/** One plan: every capability with its grant or absence, editable (M4-T03). */
import { CapabilityListResponse, PlanDetailResponse, paths } from '@solovis/shared';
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
  return (
    <>
      <h1 className="text-xl font-semibold">Plan {planId}</h1>
      {isIdentifier(planId) ? <Grants planId={planId} /> : <Failure>No such plan.</Failure>}
    </>
  );
}

function Grants({ planId }: { readonly planId: string }) {
  // A save left in flight by an earlier visit may land while this page is shown.
  const { count } = usePolicyChanges();
  const plan = useRead(paths.plan(planId), PlanDetailResponse, count);
  const capabilities = useRead(paths.capabilities(), CapabilityListResponse);
  return (
    <Loaded read={plan} what="the plan">
      {(detail) => (
        <>
          <p className="text-slate-600">{detail.name}</p>
          <Loaded read={capabilities} what="capabilities">
            {({ items }) =>
              items.map((capability) => (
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
              ))
            }
          </Loaded>
          <HistoryPanel subject={{ kind: 'plan', id: planId }} refreshKey={count} />
        </>
      )}
    </Loaded>
  );
}
