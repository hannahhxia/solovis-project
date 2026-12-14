// @vitest-environment jsdom
// M4-T03 to T05: the plan, account and check pages inside the whole app.
import './dom';
import type { Capability, EvaluationResponse } from '@solovis/shared';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
  grants: [{ capabilityKey: 'portfolios.max', value, revision: 3 }],
});
const ACCOUNT = { id: 'acct_1', name: 'Harbor', planId: 'pro' };
const accountDetail = {
  ...ACCOUNT,
  overrides: [{ capabilityKey: 'portfolios.max', effect: 'revoke', revision: 4 }],
};
const page = (items: object[], nextOffset: number | null = null) => ({ items, nextOffset });

type Server = ReturnType<typeof fakeServer>;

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
  '/v1/plans': [200, { items: [{ id: 'pro', name: 'Professional' }] }],
  '/v1/plans/pro': [200, planDetail()],
  '/v1/accounts': [200, page([ACCOUNT])],
  '/v1/accounts/acct_1': [200, accountDetail],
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
  });

  it('shows every capability with its grant, zero included, or its absence', async () => {
    await open('/plans/pro');
    expect(text(/Professional/)).not.toBeNull();
    expect(row('portfolios.max').getByText(/^Current:/).textContent).toBe('Current: 0');
    for (const key of ['api.access', 'support.tier']) {
      expect(row(key).getByText(/^Current:/).textContent).toBe('Current: Not granted');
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
    expect(row('api.access').getByText(/^Current:/).textContent).toBe('Current: Granted');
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
    await answer(page([ACCOUNT], 20));
    expect(off('Previous page')).toBe('true');
    click('Previous page');
    expect(urls(server)).toHaveLength(1);
    const next = screen.getByRole('button', { name: 'Next page' });
    next.focus();
    click('Next page');
    // Loading: the same button keeps the keyboard, and cannot skip a page.
    expect(document.activeElement).toBe(next);
    click('Next page');
    expect(urls(server)).toHaveLength(2);
    expect(urls(server).at(-1)).toBe('/v1/accounts?limit=20&offset=20');
    await answer(page([ACCOUNT]));
    expect(off('Next page')).toBe('true');
    click('Previous page');
    expect(urls(server).at(-1)).toBe('/v1/accounts?limit=20&offset=0');
    await answer(page([ACCOUNT], 20));
    click('Next page');
    await answer(page([ACCOUNT]));
    type('a&b=c');
    await wait(250);
    expect(urls(server).at(-1)).toBe('/v1/accounts?search=a%26b%3Dc&limit=20&offset=0');
    await answer(page([]));
    expect(text(/No accounts match/)).not.toBeNull();
  });
});

describe('the account page', () => {
  it('tells a revocation from a plan that simply does not grant', async () => {
    await open('/accounts/acct_1');
    expect(screen.getByRole('link', { name: 'pro' })).toBeTruthy();
    const revoked = row('portfolios.max');
    expect(revoked.getByText(/^Current:/).textContent).toBe('Current: Revoked');
    expect(revoked.getByText(/^Plan grant:/).textContent).toBe('Plan grant: 0');
    const inherited = row('api.access');
    expect(inherited.getByText(/^Current:/).textContent).toBe(
      'Current: No override (plan applies)',
    );
    expect(inherited.getByText(/^Plan grant:/).textContent).toBe('Plan grant: Not granted');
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

  it('still offers overrides when the plan cannot be read', async () => {
    await open('/accounts/acct_1', {
      ...DATA,
      '/v1/plans/pro': [503, refusal('storage_unavailable')],
    });
    expect(row('api.access').getByText(/^Plan grant:/).textContent).toBe(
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
    expect(screen.getByRole('button', { name: 'Check' })).toHaveProperty('disabled', true);
    click('Select Harbor');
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
    [FROM_PLAN, ['Allowed', 'Value0', 'Decided byThe plan’s grant', 'Plan grant0', 'overrideNone']],
    [REVOKED, ['Denied', 'ValueNone', 'account’s override', 'Plan grant5', 'overrideRevoke']],
    [RAISED, ['Allowed', 'Value9', 'account’s override', 'Plan grantNone', 'overrideGrant 9']],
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
    click('Select Granite');
    expect(result()).toBe('');
  });

  it.each([
    ['an answer about another account', 200, { ...FROM_PLAN, accountId: 'acct_2' }, 'reached'],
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
