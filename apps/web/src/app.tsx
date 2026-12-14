/** The shell: navigation, the identity banner and the routes (O13). */
import { useEffect, useRef } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import { IdentityPicker, IdentityProvider } from './identity';
import { PolicyChangesProvider } from './policy-changes';
import { AccountPage } from './accounts/account-page';
import { AccountsPage } from './accounts/accounts-page';
import { CheckPage } from './check/check-page';
import { PlanPage } from './plans/plan-page';
import { PlansPage } from './plans/plans-page';

const DESTINATIONS = [
  ['/plans', 'Plans'],
  ['/accounts', 'Accounts'],
  ['/check', 'Check entitlement'],
] as const;

function NotFound() {
  return (
    <>
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p>
        <Link className="underline" to="/plans">
          Go to plans
        </Link>
      </p>
    </>
  );
}

/** After navigating within the page, moves focus to the new content. */
function useFocusOnNavigation() {
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    main.current?.focus();
  }, [pathname]);
  return main;
}

export function App() {
  const main = useFocusOnNavigation();
  return (
    <IdentityProvider>
      <PolicyChangesProvider>
        <div className="min-h-screen bg-slate-50 font-sans text-slate-900">
          <a href="#content" className="sr-only focus:not-sr-only focus:absolute focus:p-2">
            Skip to content
          </a>
          <header className="border-b border-slate-300 bg-white">
            <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 p-4">
              <p className="font-semibold">Solovis Entitlements Admin</p>
              <nav aria-label="Main">
                <ul className="flex gap-4">
                  {DESTINATIONS.map(([to, label]) => (
                    <li key={to}>
                      <NavLink
                        to={to}
                        className={({ isActive }) =>
                          isActive ? 'font-semibold underline' : 'hover:underline'
                        }
                      >
                        {label}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
            <div className="mx-auto max-w-4xl px-4 pb-3">
              <IdentityPicker />
            </div>
          </header>
          <main id="content" ref={main} tabIndex={-1} className="mx-auto max-w-4xl space-y-3 p-4">
            <Routes>
              <Route path="/" element={<Navigate to="/plans" replace />} />
              <Route path="/plans" element={<PlansPage />} />
              <Route path="/plans/:planId" element={<PlanPage />} />
              <Route path="/accounts" element={<AccountsPage />} />
              <Route path="/accounts/:accountId" element={<AccountPage />} />
              <Route path="/check" element={<CheckPage />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </main>
        </div>
      </PolicyChangesProvider>
    </IdentityProvider>
  );
}
