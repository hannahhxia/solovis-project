/**
 * One account: its plan, and every capability with its override or absence
 * (M4-T04). The plan's grant is shown beside each as stored data, so that a
 * revocation can be told from a plan that simply does not grant. What the
 * account actually gets is only ever answered by the server's check.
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
import { isIdentifier, Loaded } from '../reading';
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
  const account = useRead(paths.account(accountId), AccountDetailResponse);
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
  const plan = useRead(paths.plan(planId), PlanDetailResponse);
  const detail = account.data;
  if (detail === null) return null;

  const planGives = (key: string) => {
    if (plan.data === null) {
      return plan.failure === null ? 'Plan grant: loading…' : 'Plan grant: could not be read';
    }
    const grant = plan.data.grants.find((g) => g.capabilityKey === key) ?? null;
    return `Plan grant: ${describeEntry({ kind: 'plan', id: planId }, grant)}`;
  };

  return capabilities.map((capability) => (
    <EntryEditor
      key={capability.key}
      capability={capability}
      target={{ kind: 'account', id: detail.id }}
      entry={detail.overrides.find((o) => o.capabilityKey === capability.key) ?? null}
      version={account.version}
      note={planGives(capability.key)}
      refresh={refreshFrom(account.reload, (fresh) =>
        fresh.overrides.find((o) => o.capabilityKey === capability.key),
      )}
    />
  ));
}
