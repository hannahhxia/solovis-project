/**
 * One account: its plan, and every capability with its current value and any
 * override (M4-T04). The server decides each current value with the same
 * resolver as a check; beside an override, the plan's own grant is shown as
 * stored data.
 */
import {
  AccountDetailResponse,
  CapabilityListResponse,
  PlanDetailResponse,
  paths,
  type Capability,
} from '@solovis/shared';
import { Link, useParams } from 'react-router';
import { useRead, type Read } from '../api/use-read';
import { describeEntry } from '../editing/describe';
import { EntryEditor } from '../editing/entry-editor';
import { refreshFrom } from '../editing/refresh';
import { HistoryPanel } from '../history/history-panel';
import { usePolicyChanges } from '../policy-changes';
import { describeFailure, isIdentifier, Loaded } from '../reading';
import { Failure } from '../states';

export function AccountPage() {
  const { accountId } = useParams();
  return (
    <>
      <h1 className="text-xl font-semibold">Account {accountId}</h1>
      {isIdentifier(accountId) ? (
        <Account accountId={accountId} />
      ) : (
        <Failure>No such account.</Failure>
      )}
    </>
  );
}

function Account({ accountId }: { readonly accountId: string }) {
  // A save left in flight by an earlier visit may land while this page is shown.
  const { count } = usePolicyChanges();
  const account = useRead(paths.account(accountId), AccountDetailResponse, count);
  const capabilities = useRead(paths.capabilities(), CapabilityListResponse);
  return (
    <Loaded read={account} what="the account">
      {(detail) => (
        <>
          <p>
            {detail.name}, on plan{' '}
            <Link className="underline" to={`/plans/${detail.planId}`}>
              {detail.planId}
            </Link>
          </p>
          <Loaded read={capabilities} what="capabilities">
            {({ items }) => (
              <Overrides account={account} planId={detail.planId} capabilities={items} />
            )}
          </Loaded>
          <HistoryPanel subject={{ kind: 'account', id: accountId }} refreshKey={count} />
        </>
      )}
    </Loaded>
  );
}

function Overrides({
  account,
  planId,
  capabilities,
}: {
  readonly account: Read<AccountDetailResponse>;
  readonly planId: string;
  readonly capabilities: readonly Capability[];
}) {
  const { count } = usePolicyChanges();
  const plan = useRead(paths.plan(planId), PlanDetailResponse, count);
  const detail = account.data;
  if (detail === null) return null;

  const planGives = (key: string) => {
    if (plan.data === null) {
      return plan.failure === null ? 'Plan grant: loading…' : 'Plan grant: could not be read';
    }
    const grant = plan.data.grants.find((g) => g.capabilityKey === key) ?? null;
    const stale = plan.failure === null ? '' : ' (may be out of date)';
    return `Plan grant${stale}: ${describeEntry({ kind: 'plan', id: planId }, grant)}`;
  };
  // The plan is read again with the account, so the two are not shown far apart.
  const reload = async () => {
    const [result] = await Promise.all([account.reload(), plan.reload()]);
    return result;
  };

  const planName = plan.data?.name ?? planId;
  const inheritedFor = (key: string) => {
    const current = detail.current.find((c) => c.capabilityKey === key);
    return current === undefined ? undefined : { current, planName };
  };

  const rows = capabilities.map((capability) => (
    <EntryEditor
      key={capability.key}
      capability={capability}
      target={{ kind: 'account', id: detail.id }}
      entry={detail.overrides.find((o) => o.capabilityKey === capability.key) ?? null}
      version={account.version}
      inherited={inheritedFor(capability.key)}
      note={planGives(capability.key)}
      refresh={refreshFrom(reload, (fresh) =>
        fresh.overrides.find((o) => o.capabilityKey === capability.key),
      )}
    />
  ));
  return (
    <>
      {plan.failure === null ? null : (
        <Failure retry={() => void plan.reload()}>
          Could not read the plan’s grants. {describeFailure(plan.failure)}
        </Failure>
      )}
      <div className="grid items-start gap-3 sm:grid-cols-2">{rows}</div>
    </>
  );
}
