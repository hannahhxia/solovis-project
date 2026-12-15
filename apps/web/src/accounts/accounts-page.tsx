/** Account search, leading to each account's overrides (M4-T04). */
import { Link } from 'react-router';
import { AccountSearch } from './account-search';

export function AccountsPage() {
  return (
    <>
      <h1 className="text-xl font-semibold">Accounts</h1>
      <AccountSearch
        action={(account) => (
          <Link className="font-semibold text-blue-800 underline" to={`/accounts/${account.id}`}>
            {account.name}
          </Link>
        )}
      />
    </>
  );
}
