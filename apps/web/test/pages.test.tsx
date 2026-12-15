// @vitest-environment jsdom
// M4-T03 to T05: the plan, account and check pages inside the whole app.
import './dom';
import type { Capability, EvaluationResponse } from '@solovis/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app';
import { CheckPage } from '../src/check/check-page';
import { IdentityProvider } from '../src/identity';
import { PolicyChangesProvider, usePolicyChanges } from '../src/policy-changes';
import { fakeServer, refusal } from './server';

afterEach(() => {
  vi.useRealTimers();
});

const CAPABILITIES: Capability[] = [
  { key: 'portfolios.max', type: 'integer', enumOptions: null, description: 'Portfolios' },
  { key: 'api.access', type: 'boolean', enumOptions: null, description: null },
  { key: 'support.tier', type: 'enum', enumOptions: ['email', 'phone'], description: null },
];
const planDetail = (value = 0) => ({
  id: 'pro',
  name: 'Professional',
  description: 'For growing teams.',
  grants: [{ capabilityKey: 'portfolios.max', value, revision: 3 }],
});
const ACCOUNT = { id: 'acct_1', name: 'Harbor', planId: 'pro' };
const DENIED = { allowed: false, value: null };
const accountDetail = {
  ...ACCOUNT,
  overrides: [{ capabilityKey: 'portfolios.max', effect: 'revoke', revision: 4 }],
  current: [
    { capabilityKey: 'api.access', source: 'default', ...DENIED },
    { capabilityKey: 'portfolios.max', source: 'override', ...DENIED },
    { capabilityKey: 'support.tier', source: 'default', ...DENIED },
  ],
};
const page = (items: object[], nextOffset: number | null = null, total = items.length) => ({
  items,
  nextOffset,
  total,
});

type Server = ReturnType<typeof fakeServer>;

/** Everything currently in an announcement region. */
const spoken = () =>
  screen
    .getAllByRole('status')
    .map((region) => region.textContent)
    .join(' | ');

const flush = async (run?: () => void) => {
  await act(async () => {
    run?.();
    await new Promise((settle) => setTimeout(settle, 0));
  });
};

/** Answers whatever is waiting, by address, until nothing new is asked. */
async function serve(server: Server, data: Record<string, [number, unknown]>, from = 0) {
  for (let at = from; at < server.sent.length; at += 1) {
    const request = server.sent[at];
    const found = data[request?.url.split('?')[0] ?? ''];
    if (request?.method === 'GET' && found !== undefined) {
      await flush(() => {
        request.answer(...found);
      });
    }
  }
}

const DATA: Record<string, [number, unknown]> = {
  '/v1/actors': [200, { items: ['demo-admin-1'] }],
  '/v1/capabilities': [200, { items: CAPABILITIES }],
  '/v1/plans': [
    200,
    {
      items: [
        { id: 'pro', name: 'Professional', description: 'For growing teams.' },
        { id: 'bare', name: 'Bare', description: null },
      ],
    },
  ],
  '/v1/plans/pro': [200, planDetail()],
  '/v1/accounts': [200, page([ACCOUNT])],
  '/v1/accounts/acct_1': [200, accountDetail],
  '/v1/history': [200, { items: [], nextBefore: null }],
};

async function open(path: string, data = DATA) {
  const server = fakeServer();
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
  await serve(server, data);
  return server;
}

const row = (key: string) => within(screen.getByRole('region', { name: key }));
const click = (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const text = (match: RegExp) => screen.queryByText(match, { exact: false });

describe('plan pages', () => {
  it('lists the plans as links', async () => {
    await open('/plans');
    expect(screen.getByRole('link', { name: 'Professional' }).getAttribute('href')).toBe(
      '/plans/pro',
    );
    expect(screen.getByText('For growing teams.')).toBeTruthy();
    // A plan without a description gets no empty line.
    const [, bare] = screen.getAllByRole('listitem');
    expect(bare?.querySelector('p')).toBeNull();
  });

  it('shows the plan’s description on its page', async () => {
    await open('/plans/pro');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Professional plan');
    expect(screen.getByText('For growing teams.')).toBeTruthy();
  });

  it('shows every capability with its grant, zero included, or its absence', async () => {
    await open('/plans/pro');
    expect(text(/Professional/)).not.toBeNull();
    expect(row('portfolios.max').getByText(/^Current value:/).textContent).toBe('Current value: 0');
    for (const key of ['api.access', 'support.tier']) {
      expect(row(key).getByText(/^Current value:/).textContent).toBe('Current value: Not granted');
    }
  });

  it('saves only the capability that was edited, then reads the plan again', async () => {
    const server = await open('/plans/pro');
    fireEvent.click(row('api.access').getByRole('button', { name: 'Add grant' }));
    fireEvent.click(row('api.access').getByRole('button', { name: 'Create grant' }));
    expect(server.edits()).toMatchObject([
      {
        url: '/v1/plans/pro/grants/api.access',
        body: { value: true, expectedRevision: null },
      },
    ]);
    const before = server.sent.length;
    const entry = { capabilityKey: 'api.access', value: true, revision: 5 };
    await flush(() => {
      server.last().answer(201, { changed: true, entry, policyRevision: 5 });
    });
    const fresh = { ...planDetail(), grants: [...planDetail().grants, entry] };
    await serve(server, { '/v1/plans/pro': [200, fresh] }, before);
    expect(row('api.access').getByText(/^Current value:/).textContent).toBe(
      'Current value: Granted',
    );
    expect(row('api.access').getByText(/^Saved\./)).toBeTruthy();
    expect(row('portfolios.max').queryByText(/^Saved\./)).toBeNull();
  });

  it('keeps a draft when reading the plan again fails', async () => {
    const server = await open('/plans/pro');
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Edit' }));
    fireEvent.change(row('portfolios.max').getByLabelText('Value'), { target: { value: '7' } });
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Save' }));
    const before = server.sent.length;
    const currentEntry = { capabilityKey: 'portfolios.max', value: 2, revision: 8 };
    await flush(() => {
      const details = { outcome: 'not_committed', currentEntry };
      server.last().answer(409, refusal('revision_conflict', details));
    });
    await serve(server, { '/v1/plans/pro': [503, refusal('storage_unavailable')] }, before);
    expect(text(/Could not refresh the plan/)).not.toBeNull();
    expect(row('portfolios.max').getByRole('alert').textContent).toContain('Your draft: 7');
  });

  it.each(['/plans/Bad%20Plan', '/accounts/Bad%20Account'])(
    'asks the server nothing for the address %s',
    async (path) => {
      const server = await open(path);
      expect(text(/No such/)).not.toBeNull();
      expect(server.sent.map((request) => request.url)).toEqual(['/v1/actors']);
    },
  );

  it('says when a plan does not exist, and can try again', async () => {
    const server = await open('/plans/gone', {
      ...DATA,
      '/v1/plans/gone': [404, refusal('plan_not_found')],
    });
    expect(screen.getByRole('alert').textContent).toContain('No such plan.');
    const before = server.sent.length;
    click('Try again');
    expect(server.sent.slice(before).map((request) => request.url)).toEqual(['/v1/plans/gone']);
  });
});

describe('account search', () => {
  const urls = (server: Server) =>
    server.sent.map((request) => request.url).filter((url) => url.startsWith('/v1/accounts?'));
  const type = (value: string) => {
    fireEvent.change(screen.getByLabelText('Search by name or account ID'), {
      target: { value },
    });
  };
  const wait = async (ms: number) => {
    await act(() => vi.advanceTimersByTimeAsync(ms));
  };

  it('waits 250 ms after typing stops, and ignores a late earlier answer', async () => {
    vi.useFakeTimers();
    const server = fakeServer();
    render(
      <MemoryRouter initialEntries={['/accounts']}>
        <App />
      </MemoryRouter>,
    );
    await wait(0);
    expect(urls(server)).toEqual(['/v1/accounts?limit=20&offset=0']);
    type('Har');
    await wait(249);
    type('  Harbor ');
    await wait(249);
    expect(urls(server)).toHaveLength(1);
    await wait(1);
    expect(urls(server).at(-1)).toBe('/v1/accounts?search=Harbor&limit=20&offset=0');
    const [first, second] = server.sent.filter((r) => r.url.startsWith('/v1/accounts?'));
    second?.answer(200, page([ACCOUNT]));
    await wait(0);
    first?.answer(200, page([{ ...ACCOUNT, id: 'acct_9', name: 'Late' }]));
    await wait(0);
    expect(screen.getByRole('link', { name: 'Harbor' })).toBeTruthy();
    expect(text(/Late/)).toBeNull();
  });

  it('pages forward and back, and a new search starts at the first page', async () => {
    vi.useFakeTimers();
    const server = fakeServer();
    render(
      <MemoryRouter initialEntries={['/accounts']}>
        <App />
      </MemoryRouter>,
    );
    const answer = async (body: unknown) => {
      server.sent
        .filter((r) => r.url.startsWith('/v1/accounts?'))
        .at(-1)
        ?.answer(200, body);
      await wait(0);
    };
    const off = (name: string) =>
      screen.getByRole('button', { name }).getAttribute('aria-disabled');
    await wait(0);
    await answer(page([ACCOUNT], 20, 41));
    expect(off('Previous page')).toBe('true');
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();
    click('Previous page');
    expect(urls(server)).toHaveLength(1);
    const next = screen.getByRole('button', { name: 'Next page' });
    next.focus();
    click('Next page');
    // Loading: the same button keeps the keyboard, and cannot skip a page.
    expect(document.activeElement).toBe(next);
    expect(next.hasAttribute('disabled')).toBe(false);
    click('Next page');
    expect(urls(server)).toHaveLength(2);
    expect(urls(server).at(-1)).toBe('/v1/accounts?limit=20&offset=20');
    await answer(page([ACCOUNT], null, 41));
    expect(off('Next page')).toBe('true');
    expect(screen.getByText('Page 2 of 3')).toBeTruthy();
    click('Previous page');
    expect(urls(server).at(-1)).toBe('/v1/accounts?limit=20&offset=0');
    await answer(page([ACCOUNT], 20));
    click('Next page');
    await answer(page([ACCOUNT]));
    type('a&b=c');
    await wait(250);
    expect(urls(server).at(-1)).toBe('/v1/accounts?search=a%26b%3Dc&limit=20&offset=0');
    await answer(page([]));
    // Nothing matched, so there are no pages to number.
    expect(screen.queryByText(/^Page \d/)).toBeNull();
    expect(text(/No accounts match\./)).not.toBeNull();
    expect(spoken()).toContain('No accounts match for a&b=c');
  });

  it('announces each page of results in a region that was already there', async () => {
    const server = fakeServer();
    render(
      <MemoryRouter initialEntries={['/accounts']}>
        <App />
      </MemoryRouter>,
    );
    const [region] = screen.getAllByRole('status').filter((r) => r.textContent === '');
    await serve(server, { ...DATA, '/v1/accounts': [200, page([ACCOUNT], 20, 41)] });
    expect(region?.textContent).toBe('Accounts 1 to 1 shown, page 1 of 3');
    const before = server.sent.length;
    click('Next page');
    await serve(server, { ...DATA, '/v1/accounts': [200, page([ACCOUNT], 40, 41)] }, before);
    expect(spoken()).toContain('Accounts 21 to 21 shown, page 2 of 3');
  });
});

const current = (key: string) => row(key).getByText(/^(Current|Last read) value:/).textContent;
const entryOf = (key: string, value: unknown, revision: number) => ({
  capabilityKey: key,
  value,
  revision,
});

describe('after a conflict or a lost answer', () => {
  const PLAN = '/v1/plans/pro';
  const withGrants = (...grants: object[]) => ({ ...planDetail(), grants });
  // A second row that can be saved with nothing changed.
  const TIER = entryOf('support.tier', 'email', 1);

  async function conflicting() {
    const server = await open(PLAN.slice(3), {
      ...DATA,
      [PLAN]: [200, withGrants(TIER, entryOf('portfolios.max', 3, 3))],
    });
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Edit' }));
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Save' }));
    return server;
  }
  const conflict = async (server: Server) => {
    await flush(() => {
      const currentEntry = entryOf('portfolios.max', 5, 8);
      const details = { outcome: 'not_committed', currentEntry };
      server.last().answer(409, refusal('revision_conflict', details));
    });
  };
  const lost = async (server: Server) => {
    await flush(() => {
      server.last().drop();
    });
  };

  it('shows the plan as read again, and follows later reads', async () => {
    const server = await conflicting();
    let before = server.sent.length;
    await conflict(server);
    const reread = withGrants(TIER, entryOf('portfolios.max', 6, 9));
    await serve(server, { [PLAN]: [200, reread] }, before);
    expect(current('portfolios.max')).toBe('Current value: 6');
    expect(row('portfolios.max').getByRole('alert').textContent).toContain('Now on the server: 6');
    // A later good read replaces it again.
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Discard draft' }));
    fireEvent.click(row('support.tier').getByRole('button', { name: 'Edit' }));
    fireEvent.click(row('support.tier').getByRole('button', { name: 'Save' }));
    before = server.sent.length;
    await flush(() => {
      server.last().answer(200, { changed: false, entry: TIER, policyRevision: 9 });
    });
    await serve(server, { [PLAN]: [200, withGrants(entryOf('portfolios.max', 7, 10))] }, before);
    expect(current('portfolios.max')).toBe('Current value: 7');
  });

  it('invents nothing when the plan cannot be read again', async () => {
    const server = await conflicting();
    const before = server.sent.length;
    await conflict(server);
    await serve(server, { [PLAN]: [503, refusal('storage_unavailable')] }, before);
    expect(current('portfolios.max')).toBe('Current value: 5');
    expect(text(/Not granted\. A matching/)).toBeNull();
  });

  /** Saves one row with nothing to change, then answers the re-read with `data`. */
  async function otherRowReads(server: Server, button: string, save: string, data: typeof DATA) {
    // On an account the other row is the revoked override; on a plan, the tier.
    const other = server.sent.some((r) => r.url.includes('/accounts/acct_1'))
      ? 'api.access'
      : 'support.tier';
    fireEvent.click(row(other).getByRole('button', { name: button }));
    fireEvent.click(row(other).getByRole('button', { name: save }));
    const before = server.sent.length;
    const entry = { capabilityKey: 'api.access', effect: 'revoke', revision: 1 };
    const plain = TIER;
    await flush(() => {
      const account = server.last().url.includes('/accounts/');
      const body = { changed: false, entry: account ? entry : plain, policyRevision: 9 };
      server.last().answer(200, body);
    });
    await serve(server, data, before);
  }

  it('lets a read made for another row replace a value held after a failed one', async () => {
    const server = await conflicting();
    const before = server.sent.length;
    await conflict(server);
    await serve(server, { [PLAN]: [503, refusal('storage_unavailable')] }, before);
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Discard draft' }));
    expect(current('portfolios.max')).toBe('Current value: 5');
    const later = withGrants(TIER, entryOf('portfolios.max', 7, 10));
    await otherRowReads(server, 'Edit', 'Save', { [PLAN]: [200, later] });
    expect(current('portfolios.max')).toBe('Current value: 7');
  });

  it('does the same on an account page', async () => {
    const ACCOUNT_URL = '/v1/accounts/acct_1';
    const revoked = { capabilityKey: 'api.access', effect: 'revoke', revision: 1 };
    const held = { capabilityKey: 'portfolios.max', effect: 'grant', value: 2, revision: 4 };
    const server = await open('/accounts/acct_1', {
      ...DATA,
      [ACCOUNT_URL]: [200, { ...accountDetail, overrides: [revoked, held] }],
    });
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Edit' }));
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Save' }));
    const before = server.sent.length;
    await flush(() => {
      const currentEntry = { ...held, value: 5, revision: 8 };
      const details = { outcome: 'not_committed', currentEntry };
      server.last().answer(409, refusal('revision_conflict', details));
    });
    const failed: typeof DATA = {
      ...DATA,
      [ACCOUNT_URL]: [503, refusal('storage_unavailable')],
    };
    await serve(server, failed, before);
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Discard draft' }));
    expect(current('portfolios.max')).toBe('Current value: 5, set for this account');
    const later = { ...accountDetail, overrides: [revoked, { ...held, value: 7 }] };
    await otherRowReads(server, 'Edit', 'Save', { ...DATA, [ACCOUNT_URL]: [200, later] });
    expect(current('portfolios.max')).toBe('Current value: 7, set for this account');
  });

  it('reports this capability’s own entry after a lost answer', async () => {
    const server = await conflicting();
    const before = server.sent.length;
    await lost(server);
    const fresh = withGrants(entryOf('api.access', true, 1), entryOf('portfolios.max', 4, 9));
    await serve(
      server,
      { [PLAN]: [200, fresh], '/v1/history': [200, { items: [], nextBefore: null }] },
      before,
    );
    expect(row('portfolios.max').getByRole('alert').textContent).toContain('Now on the server: 4');
    expect(current('portfolios.max')).toBe('Current value: 4');
  });

  it('reports the right override on an account with several', async () => {
    const overrides = [
      { capabilityKey: 'api.access', effect: 'revoke', revision: 1 },
      { capabilityKey: 'portfolios.max', effect: 'grant', value: 2, revision: 4 },
    ];
    const ACCOUNT_URL = '/v1/accounts/acct_1';
    const data: typeof DATA = {
      ...DATA,
      [ACCOUNT_URL]: [200, { ...accountDetail, overrides }],
    };
    const server = await open('/accounts/acct_1', data);
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Edit' }));
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Save' }));
    const before = server.sent.length;
    await lost(server);
    await serve(server, { ...data, '/v1/history': [200, { items: [], nextBefore: null }] }, before);
    expect(row('portfolios.max').getByRole('alert').textContent).toContain(
      'Now on the server: Override: 2',
    );
  });

  it('reads a plan again when a save from an earlier visit lands', async () => {
    const server = await open('/plans/pro');
    fireEvent.click(row('api.access').getByRole('button', { name: 'Add grant' }));
    fireEvent.click(row('api.access').getByRole('button', { name: 'Create grant' }));
    const [save] = server.edits();
    let before = server.sent.length;
    fireEvent.click(screen.getByRole('link', { name: 'Plans' }));
    await serve(server, DATA, before);
    before = server.sent.length;
    fireEvent.click(screen.getByRole('link', { name: 'Professional' }));
    await serve(server, DATA, before);
    expect(current('api.access')).toBe('Current value: Not granted');
    before = server.sent.length;
    const entry = entryOf('api.access', true, 5);
    await flush(() => {
      save?.answer(201, { changed: true, entry, policyRevision: 5 });
    });
    await serve(server, { [PLAN]: [200, withGrants(entry)] }, before);
    expect(current('api.access')).toBe('Current value: Granted');
  });

  it('shows and edits an enum grant on a plan', async () => {
    const server = await open('/plans/pro', {
      ...DATA,
      [PLAN]: [200, withGrants(entryOf('support.tier', 'email', 2))],
    });
    expect(current('support.tier')).toBe('Current value: email');
    fireEvent.click(row('support.tier').getByRole('button', { name: 'Edit' }));
    fireEvent.change(row('support.tier').getByLabelText('Value'), { target: { value: 'phone' } });
    fireEvent.click(row('support.tier').getByRole('button', { name: 'Save' }));
    expect(server.last()).toMatchObject({
      url: '/v1/plans/pro/grants/support.tier',
      body: { value: 'phone', expectedRevision: 2 },
    });
    expect(spoken()).toContain('Saving support.tier');
  });
});

describe('the account page', () => {
  it('says that account history leaves out plan changes, and plan history needs no such note', async () => {
    await open('/accounts/acct_1');
    expect(screen.getByText(/Changes to its plan are not included/)).toBeTruthy();
    cleanup();
    await open('/plans/pro');
    expect(screen.queryByText(/Changes to its plan are not included/)).toBeNull();
  });

  it('tells a revocation from a plan that simply does not grant', async () => {
    await open('/accounts/acct_1');
    expect(screen.getByRole('link', { name: 'pro' })).toBeTruthy();
    const revoked = row('portfolios.max');
    expect(revoked.getByText(/^Current value:/).textContent).toBe(
      'Current value: Revoked for this account',
    );
    expect(revoked.getByText(/^Plan grant:/).textContent).toBe('Plan grant: 0');
    const inherited = row('api.access');
    expect(inherited.getByText(/^Current value:/).textContent).toBe('Current value: Not granted');
    const badge = (card: typeof revoked) =>
      card.getByText(/^(Granted|Not granted|Revoked)$/, { selector: 'span' }).textContent;
    expect([badge(revoked), badge(inherited)]).toEqual(['Revoked', 'Not granted']);
    // With no override the current value says it all.
    expect(inherited.queryByText(/^Plan grant:/)).toBeNull();
  });

  it('shows what the server says an account gets where it has no override', async () => {
    await open('/accounts/acct_1', {
      ...DATA,
      '/v1/accounts/acct_1': [
        200,
        {
          ...accountDetail,
          current: [
            { capabilityKey: 'api.access', source: 'plan', allowed: true, value: true },
            accountDetail.current[1],
            { capabilityKey: 'support.tier', source: 'plan', allowed: true, value: 'phone' },
          ],
        },
      ],
    });
    // The plan read here grants neither: the words come from the server's answer.
    expect(current('api.access')).toBe('Current value: Granted, from the Professional plan');
    expect(current('support.tier')).toBe('Current value: phone, from the Professional plan');
    expect(current('portfolios.max')).toBe('Current value: Revoked for this account');
    const granted = row('api.access').getByText('Granted', { selector: 'span' });
    expect(granted).toBeTruthy();
  });

  it('shows no older inherited value after a removal it could not read back', async () => {
    const ACCOUNT_URL = '/v1/accounts/acct_1';
    const held = { capabilityKey: 'api.access', effect: 'grant', value: true, revision: 1 };
    const before = {
      ...accountDetail,
      overrides: [held],
      current: [
        { capabilityKey: 'api.access', source: 'override', allowed: true, value: true },
        ...accountDetail.current.slice(1),
      ],
    };
    const server = await open('/accounts/acct_1', { ...DATA, [ACCOUNT_URL]: [200, before] });
    fireEvent.click(row('api.access').getByRole('button', { name: 'Remove override' }));
    fireEvent.click(row('api.access').getByRole('button', { name: 'Confirm removal' }));
    const sent = server.sent.length;
    await flush(() => {
      server.last().answer(200, { changed: true, entry: null, policyRevision: 9 });
    });
    const failed: typeof DATA = { ...DATA, [ACCOUNT_URL]: [503, refusal('storage_unavailable')] };
    await serve(server, failed, sent);
    expect(current('api.access')).toBe('Current value: No override');
    expect(row('api.access').queryByText(/^(Granted|Not granted|Revoked)$/)).toBeNull();
  });

  it('edits the override of that account and capability only', async () => {
    const server = await open('/accounts/acct_1');
    fireEvent.click(row('support.tier').getByRole('button', { name: 'Add override' }));
    fireEvent.change(row('support.tier').getByLabelText('Value'), { target: { value: 'phone' } });
    fireEvent.click(row('support.tier').getByRole('button', { name: 'Create override' }));
    expect(server.last()).toMatchObject({
      method: 'PUT',
      url: '/v1/accounts/acct_1/overrides/support.tier',
      body: { effect: 'grant', value: 'phone', expectedRevision: null },
    });
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Remove override' }));
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Confirm removal' }));
    expect(server.last()).toMatchObject({
      method: 'POST',
      url: '/v1/accounts/acct_1/overrides/portfolios.max/remove',
      body: { expectedRevision: 4 },
    });
  });

  async function savingOverride() {
    const server = await open('/accounts/acct_1');
    fireEvent.click(row('api.access').getByRole('button', { name: 'Add override' }));
    fireEvent.click(row('api.access').getByRole('button', { name: 'Create override' }));
    const before = server.sent.length;
    await flush(() => {
      const entry = { capabilityKey: 'api.access', effect: 'grant', value: true, revision: 7 };
      server.last().answer(201, { changed: true, entry, policyRevision: 7 });
    });
    return { server, before };
  }
  const planNote = () => row('portfolios.max').getByText(/^Plan grant/).textContent;

  it('reads the plan again with the account, so its grant is not left behind', async () => {
    const { server, before } = await savingOverride();
    await serve(server, { ...DATA, '/v1/plans/pro': [200, planDetail(4242)] }, before);
    expect(planNote()).toBe('Plan grant: 4242');
    expect(spoken()).toContain('api.access was saved');
  });

  it('reads the plan again even when the save changed nothing', async () => {
    const server = await open('/accounts/acct_1');
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Edit' }));
    fireEvent.click(row('portfolios.max').getByRole('button', { name: 'Save' }));
    const before = server.sent.length;
    await flush(() => {
      const entry = { capabilityKey: 'portfolios.max', effect: 'revoke', revision: 4 };
      server.last().answer(200, { changed: false, entry, policyRevision: 4 });
    });
    await serve(server, { ...DATA, '/v1/plans/pro': [200, planDetail(77)] }, before);
    expect(planNote()).toBe('Plan grant: 77');
  });

  it('says so, and offers to retry, when the plan cannot be read again', async () => {
    const { server, before } = await savingOverride();
    await serve(
      server,
      { ...DATA, '/v1/plans/pro': [503, refusal('storage_unavailable')] },
      before,
    );
    expect(planNote()).toBe('Plan grant (may be out of date): 0');
    const retried = server.sent.length;
    click('Try again');
    expect(server.sent.slice(retried).map((request) => request.url)).toEqual(['/v1/plans/pro']);
  });

  it('keeps another row’s draft when the plan cannot be read again', async () => {
    const server = await open('/accounts/acct_1');
    fireEvent.click(row('support.tier').getByRole('button', { name: 'Add override' }));
    fireEvent.change(row('support.tier').getByLabelText('Value'), { target: { value: 'phone' } });
    fireEvent.click(row('api.access').getByRole('button', { name: 'Add override' }));
    fireEvent.click(row('api.access').getByRole('button', { name: 'Create override' }));
    const before = server.sent.length;
    await flush(() => {
      const entry = { capabilityKey: 'api.access', effect: 'grant', value: true, revision: 7 };
      server.last().answer(201, { changed: true, entry, policyRevision: 7 });
    });
    const failed: typeof DATA = {
      ...DATA,
      '/v1/plans/pro': [503, refusal('storage_unavailable')],
    };
    await serve(server, failed, before);
    expect(row('support.tier').getByLabelText('Value')).toHaveProperty('value', 'phone');
  });

  it('reads the account and its plan again when a save from an earlier visit lands', async () => {
    const server = await open('/accounts/acct_1');
    fireEvent.click(row('api.access').getByRole('button', { name: 'Add override' }));
    fireEvent.click(row('api.access').getByRole('button', { name: 'Create override' }));
    const [save] = server.edits();
    let before = server.sent.length;
    fireEvent.click(screen.getByRole('link', { name: 'Accounts' }));
    await serve(server, DATA, before);
    before = server.sent.length;
    fireEvent.click(screen.getByRole('link', { name: 'Harbor' }));
    await serve(server, DATA, before);
    before = server.sent.length;
    const entry = { capabilityKey: 'api.access', effect: 'grant', value: true, revision: 7 };
    await flush(() => {
      save?.answer(201, { changed: true, entry, policyRevision: 7 });
    });
    await serve(
      server,
      {
        ...DATA,
        '/v1/accounts/acct_1': [
          200,
          { ...accountDetail, overrides: [...accountDetail.overrides, entry] },
        ],
        '/v1/plans/pro': [200, planDetail(31)],
      },
      before,
    );
    expect(current('api.access')).toBe('Current value: Granted, set for this account');
    expect(planNote()).toBe('Plan grant: 31');
  });

  it('still offers overrides when the plan cannot be read', async () => {
    await open('/accounts/acct_1', {
      ...DATA,
      '/v1/plans/pro': [503, refusal('storage_unavailable')],
    });
    expect(row('portfolios.max').getByText(/^Plan grant:/).textContent).toBe(
      'Plan grant: could not be read',
    );
    expect(row('api.access').getByRole('button', { name: 'Add override' })).toBeTruthy();
  });
});

const BASE = { accountId: 'acct_1', capability: 'portfolios.max', type: 'integer' } as const;
const FROM_PLAN: EvaluationResponse = {
  ...BASE,
  policyRevision: 12,
  allowed: true,
  value: 0,
  explanation: { source: 'plan', plan: { id: 'pro', grant: { value: 0 } }, override: null },
};
const REVOKED: EvaluationResponse = {
  ...BASE,
  policyRevision: 13,
  allowed: false,
  value: null,
  explanation: {
    source: 'override',
    plan: { id: 'pro', grant: { value: 5 } },
    override: { effect: 'revoke' },
  },
};
const RAISED: EvaluationResponse = {
  ...BASE,
  policyRevision: 14,
  allowed: true,
  value: 9,
  explanation: {
    source: 'override',
    plan: { id: 'pro', grant: null },
    override: { effect: 'grant', value: 9 },
  },
};
const DEFAULT: EvaluationResponse = {
  ...BASE,
  policyRevision: 15,
  allowed: false,
  value: null,
  explanation: { source: 'default', plan: { id: 'pro', grant: null }, override: null },
};
const URL = '/v1/accounts/acct_1/entitlements/portfolios.max';

describe('the check page', () => {
  function Edit() {
    const { announce } = usePolicyChanges();
    return (
      <button
        type="button"
        onClick={() => {
          announce(20);
        }}
      >
        another edit
      </button>
    );
  }

  async function chosen() {
    const server = fakeServer({ honourAbort: false });
    render(
      <IdentityProvider>
        <PolicyChangesProvider>
          <Edit />
          <CheckPage />
        </PolicyChangesProvider>
      </IdentityProvider>,
    );
    await serve(server, {
      ...DATA,
      '/v1/accounts': [200, page([ACCOUNT, { ...ACCOUNT, id: 'acct_2', name: 'Granite' }])],
    });
    click('Harbor');
    expect(screen.getByRole('button', { name: 'Check' })).toHaveProperty('disabled', true);
    choose('portfolios.max');
    return server;
  }
  const choose = (value: string) => {
    fireEvent.change(screen.getByLabelText('Capability'), { target: { value } });
  };
  const result = () => screen.queryByRole('region', { name: 'Result' })?.textContent ?? '';
  const answered = async (server: Server, body: unknown, status = 200) => {
    await flush(() => {
      server.last().answer(status, body);
    });
  };

  it.each([
    [FROM_PLAN, ['Allowed', 'value0', 'by the plan’s grant', 'Plan grant0', 'overrideNone']],
    [REVOKED, ['Denied', 'valueNo access', 'Revoked by', 'Plan grant5', 'overrideRevoke']],
    [RAISED, ['Allowed', 'value9', 'account’s override', 'Plan grantNone', 'overrideGrant 9']],
    [DEFAULT, ['Denied', 'denied by default', 'Plan grantNone', 'overrideNone']],
  ])('shows the server’s whole answer, revision %#', async (answer, expected) => {
    const server = await chosen();
    click('Check');
    expect(server.last()).toMatchObject({ method: 'GET', url: URL });
    await answered(server, answer);
    const shown = result();
    for (const part of [...expected, 'Planpro', `revision${String(answer.policyRevision)}`]) {
      expect(shown).toContain(part);
    }
  });

  it('marks a result out of date once policy changes', async () => {
    const server = await chosen();
    click('Check');
    await answered(server, FROM_PLAN);
    expect(result()).not.toContain('Out of date');
    click('another edit');
    expect(result()).toContain('Out of date');
    expect(result()).toContain('Was: Allowed');
    expect(result()).toContain('Value when checked');
    expect(result()).not.toContain('Resolved value');
    click('Check');
    await answered(server, REVOKED);
    expect(result()).not.toContain('Out of date');
  });

  it('marks it out of date when policy changed while it was being asked', async () => {
    const server = await chosen();
    click('Check');
    click('another edit');
    await answered(server, FROM_PLAN);
    expect(result()).toContain('Out of date');
  });

  it('offers no capability until an account is chosen', async () => {
    const server = await chosen();
    click('Change account');
    expect(screen.queryByLabelText('Capability')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check' })).toBeNull();
    expect(screen.getByText('Pick an account first.')).toBeTruthy();
    await serve(server, DATA);
  });

  it('moves focus on when selecting removes the control used', async () => {
    const server = await chosen();
    expect(document.activeElement).toBe(screen.getByLabelText('Capability'));
    const before = server.sent.length;
    click('Change account');
    expect(document.activeElement).toBe(screen.getByLabelText('Search by name or account ID'));
    await serve(server, DATA, before);
  });

  it('announces the progress and the decision in a region that was already there', async () => {
    const server = await chosen();
    const region = screen.getAllByRole('status')[0];
    expect(region?.textContent).toBe('');
    click('Check');
    expect(region?.textContent).toBe('Checking…');
    await answered(server, FROM_PLAN);
    expect(region?.textContent).toBe('Allowed, value 0, acct_1, portfolios.max');
    click('another edit');
    expect(region?.textContent).toContain('Out of date');
  });

  it('shows no earlier result while checking again', async () => {
    const server = await chosen();
    click('Check');
    await answered(server, FROM_PLAN);
    click('Check');
    expect(result()).toBe('');
  });

  it('lets an overtaken or cleared check say nothing at all', async () => {
    const server = await chosen();
    click('Check');
    const first = server.last();
    click('Check');
    await answered(server, FROM_PLAN);
    await flush(() => {
      first.answer(200, REVOKED);
    });
    expect(result()).toContain('Allowed');
    expect(screen.queryByRole('alert')).toBeNull();
    click('Check');
    const late = server.last();
    choose('api.access');
    await flush(() => {
      late.answer(200, REVOKED);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(result()).toBe('');
  });

  it('clears the result on a new selection, and ignores its late answer', async () => {
    const server = await chosen();
    click('Check');
    await answered(server, FROM_PLAN);
    choose('api.access');
    expect(result()).toBe('');
    choose('portfolios.max');
    click('Check');
    const late = server.last();
    const before = server.sent.length;
    click('Change account');
    await flush(() => {
      late.answer(200, REVOKED);
    });
    expect(result()).toBe('');
    await serve(
      server,
      { '/v1/accounts': [200, page([{ ...ACCOUNT, id: 'acct_2', name: 'Granite' }])] },
      before,
    );
    click('Granite');
    expect(result()).toBe('');
  });

  it.each([
    ['an answer about another account', 200, { ...FROM_PLAN, accountId: 'acct_2' }, 'reached'],
    ['one about another capability', 200, { ...FROM_PLAN, capability: 'api.access' }, 'reached'],
    ['a malformed answer', 200, { allowed: true }, 'reached'],
    ['a missing account', 404, refusal('account_not_found'), 'No such account'],
  ])('shows no result for %s', async (_name, status, body, message) => {
    const server = await chosen();
    click('Check');
    await answered(server, body, status);
    expect(result()).toBe('');
    expect(screen.getByRole('alert').textContent).toContain(message);
  });
});

describe('history on the pages', () => {
  const reads = (server: Server) =>
    server.sent.map((request) => request.url).filter((url) => url.startsWith('/v1/history?'));

  it.each([
    ['/plans/pro', 'subjectKind=plan&subjectId=pro', 'api.access', 'Add grant', 'Create grant'],
    [
      '/accounts/acct_1',
      'subjectKind=account&subjectId=acct_1',
      'api.access',
      'Add override',
      'Create override',
    ],
  ])('belongs to %s and is read again after a confirmed save', async (path, query, key, ...use) => {
    const server = await open(path);
    expect(reads(server)).toEqual([`/v1/history?${query}&limit=20`]);
    expect(screen.getByRole('region', { name: 'History' })).toBeTruthy();
    for (const name of use) fireEvent.click(row(key).getByRole('button', { name }));
    expect(reads(server)).toHaveLength(1);
    await flush(() => {
      const entry = path.startsWith('/plans')
        ? { capabilityKey: key, value: true, revision: 5 }
        : { capabilityKey: key, effect: 'grant', value: true, revision: 5 };
      server.last().answer(201, { changed: true, entry, policyRevision: 5 });
    });
    expect(reads(server)).toHaveLength(2);
  });
});
