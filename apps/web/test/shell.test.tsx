// M4-T01: what each address shows. Effects and navigation need a browser (M4-T07).
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from '../src/app';

const render = (path: string) =>
  renderToString(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  ).replaceAll('<!-- -->', '');

describe('the shell', () => {
  it.each([
    ['/plans', 'Plans'],
    ['/plans/pro', 'Plan pro'],
    ['/accounts', 'Accounts'],
    ['/accounts/acct_000001', 'Account acct_000001'],
    ['/check', 'Check entitlement'],
    ['/nowhere', 'Page not found'],
  ])('shows %s under its own heading', (path, heading) => {
    expect(render(path)).toMatch(new RegExp(`<h1[^>]*>${heading}</h1>`));
  });

  it('offers the three destinations and marks the current one', () => {
    const page = render('/accounts');
    for (const to of ['/plans', '/accounts', '/check']) expect(page).toContain(`href="${to}"`);
    expect(page).toMatch(/aria-current="page"[^>]*href="\/accounts"/);
  });

  it('names the service and says the identity is only a label', () => {
    const page = render('/plans');
    expect(page).toContain('Solovis Entitlement Service');
    expect(page).toContain('Admin:');
    expect(page).toContain('there is no sign-in');
    expect(page).not.toContain('>None<');
  });
});
