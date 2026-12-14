/** Route placeholders. Each is replaced by its own task's page (M4-T03 to T05). */
import { useParams } from 'react-router';
import { Empty } from '../states';

const notBuilt = <Empty>This page is not built yet.</Empty>;

export function PlansPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Plans</h1>
      {notBuilt}
    </>
  );
}

export function PlanPage() {
  const { planId } = useParams();
  return (
    <>
      <h1 className="text-xl font-semibold">Plan {planId}</h1>
      {notBuilt}
    </>
  );
}

export function AccountsPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Accounts</h1>
      {notBuilt}
    </>
  );
}

export function AccountPage() {
  const { accountId } = useParams();
  return (
    <>
      <h1 className="text-xl font-semibold">Account {accountId}</h1>
      {notBuilt}
    </>
  );
}

export function CheckPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Check entitlement</h1>
      {notBuilt}
    </>
  );
}
