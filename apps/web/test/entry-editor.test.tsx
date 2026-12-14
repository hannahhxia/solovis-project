// @vitest-environment jsdom
// M4-T02: drafts, conflicts, unknown outcomes and refreshes (O13, O16).
import './dom';
import type { Capability } from '@solovis/shared';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Entry } from '../src/api/client';
import type { Target } from '../src/editing/draft';
import { EntryEditor } from '../src/editing/entry-editor';
import { IdentityProvider, IdentityPicker } from '../src/identity';
import { PolicyChangesProvider, usePolicyChanges } from '../src/policy-changes';
import { fakeServer, refusal } from './server';

const INTEGER: Capability = {
  key: 'portfolios.max',
  type: 'integer',
  enumOptions: null,
  description: 'How many portfolios',
};
const BOOLEAN: Capability = {
  key: 'exports.enabled',
  type: 'boolean',
  enumOptions: null,
  description: null,
};
const ENUM: Capability = {
  key: 'support.tier',
  type: 'enum',
  enumOptions: ['email', 'phone'],
  description: null,
};
const PLAN: Target = { kind: 'plan', id: 'pro' };
const ACCOUNT: Target = { kind: 'account', id: 'acct_000001' };

const grant = (value: number, revision: number): Entry => ({
  capabilityKey: INTEGER.key,
  value,
  revision,
});
const saved = (entry: Entry | null, changed = true) => ({ changed, entry, policyRevision: 9 });
const notCommitted = { outcome: 'not_committed' };

function Signal() {
  const { count, revision } = usePolicyChanges();
  return <output data-testid="signal">{`${String(count)}:${String(revision)}`}</output>;
}

/** The server's entry as a re-read would return it, or `null` when reads fail. */
interface Parent {
  current: { entry: Entry | null } | null;
  reads: number;
}

function setUp(
  entry: Entry | null,
  { capability = INTEGER, target = PLAN }: { capability?: Capability; target?: Target } = {},
) {
  const server = fakeServer();
  const parent: Parent = { current: { entry }, reads: 0 };
  const refresh = () => {
    parent.reads += 1;
    return Promise.resolve(
      parent.current === null
        ? ({ ok: false } as const)
        : ({ ok: true, entry: parent.current.entry } as const),
    );
  };
  const tree = (shown: Entry | null, at: Target) => (
    <IdentityProvider>
      <PolicyChangesProvider>
        <IdentityPicker />
        <Signal />
        <EntryEditor capability={capability} target={at} entry={shown} refresh={refresh} />
      </PolicyChangesProvider>
    </IdentityProvider>
  );
  const view = render(tree(entry, target));
  return {
    server,
    parent,
    show: (shown: Entry | null, at = target) => {
      view.rerender(tree(shown, at));
    },
  };
}

const press = (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const type = (label: string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};
const answer = async (run: () => void) => {
  await act(async () => {
    run();
    await new Promise((settle) => setTimeout(settle, 0));
  });
};
const shows = (text: RegExp) => screen.getByText(text, { exact: false });
const absent = (text: RegExp) => screen.queryByText(text, { exact: false }) === null;
const current = () => screen.getByText('Current:', { exact: false }).textContent;
const signal = () => screen.getByTestId('signal').textContent;

describe('typed values', () => {
  it.each(['', ' 5', '-1', '1.5', '01', '1e3', 'five', '9007199254740992'])(
    'sends nothing for the integer "%s"',
    (text) => {
      const { server } = setUp(grant(3, 1));
      press('Edit');
      type('Value', text);
      press('Save');
      expect(screen.getByRole('alert').textContent).toContain('whole number');
      expect(server.edits()).toHaveLength(0);
    },
  );

  it.each([
    ['0', 0],
    ['9007199254740991', 9007199254740991],
  ])('sends %s as the number it is', (text, value) => {
    const { server } = setUp(grant(3, 4));
    press('Edit');
    type('Value', text);
    press('Save');
    expect(server.edits()).toMatchObject([
      {
        method: 'PUT',
        url: '/v1/plans/pro/grants/portfolios.max',
        body: { value, expectedRevision: 4 },
      },
    ]);
  });

  it('shows zero as a value, not as absent', () => {
    setUp(grant(0, 1));
    expect(current()).toBe('Current: 0');
  });

  it('creates a boolean grant as true, expecting no entry', () => {
    const { server } = setUp(null, { capability: BOOLEAN });
    press('Add grant');
    press('Create grant');
    expect(server.last().body).toEqual({ value: true, expectedRevision: null });
  });

  it('takes an enum from the catalog only, and requires a choice', () => {
    const { server } = setUp(null, { capability: ENUM });
    press('Add grant');
    press('Create grant');
    expect(server.edits()).toHaveLength(0);
    type('Value', 'phone');
    press('Create grant');
    expect(server.last().body).toEqual({ value: 'phone', expectedRevision: null });
  });

  it('revokes an override with no value', () => {
    const { server } = setUp(null, { target: ACCOUNT });
    press('Add override');
    type('Override', 'revoke');
    expect(screen.queryByLabelText('Value')).toBeNull();
    press('Create override');
    expect(server.last()).toMatchObject({
      url: '/v1/accounts/acct_000001/overrides/portfolios.max',
      body: { effect: 'revoke', expectedRevision: null },
    });
    expect(server.last().body).not.toHaveProperty('value');
  });

  it('omits a blank reason, trims one, and refuses a long one', () => {
    const { server } = setUp(grant(3, 1));
    press('Edit');
    type('Reason (optional)', 'x'.repeat(501));
    press('Save');
    expect(screen.getByRole('alert').textContent).toContain('500');
    expect(server.edits()).toHaveLength(0);
    type('Reason (optional)', '  because  ');
    press('Save');
    expect(server.last().body).toMatchObject({ reason: 'because' });
  });
});

describe('saving', () => {
  it('removes only after confirmation, with the token', () => {
    const { server } = setUp(grant(3, 4));
    press('Remove grant');
    expect(server.edits()).toHaveLength(0);
    expect(shows(/Remove this grant\?/)).toBeTruthy();
    press('Confirm removal');
    expect(server.edits()).toMatchObject([
      {
        method: 'POST',
        url: '/v1/plans/pro/grants/portfolios.max/remove',
        body: { expectedRevision: 4 },
      },
    ]);
  });

  it('cannot be submitted twice while pending', () => {
    const { server } = setUp(grant(3, 1));
    press('Edit');
    const form = screen.getByRole('button', { name: 'Save' }).closest('form') as HTMLFormElement;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    fireEvent.submit(form);
    expect(server.edits()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Saving…' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    expect(absent(/Saved\./)).toBe(true);
  });

  it('says saved, shows the new value and announces the revision', async () => {
    const { server, parent, show } = setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    press('Save');
    parent.current = { entry: grant(8, 2) };
    await answer(() => {
      server.last().answer(200, saved(grant(8, 2)));
    });
    show(grant(8, 2));
    expect(shows(/Saved\./)).toBeTruthy();
    expect(current()).toBe('Current: 8');
    expect(parent.reads).toBe(1);
    expect(signal()).toBe('1:9');
  });

  it('announces nothing when nothing changed', async () => {
    const { server } = setUp(grant(3, 1));
    press('Edit');
    press('Save');
    await answer(() => {
      server.last().answer(200, saved(grant(3, 1), false));
    });
    expect(shows(/Nothing to change/)).toBeTruthy();
    expect(signal()).toBe('0:null');
  });

  it('keeps a confirmed save apart from a failed refresh', async () => {
    const { server, parent } = setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    press('Save');
    parent.current = null;
    await answer(() => {
      server.last().answer(200, saved(grant(8, 2)));
    });
    expect(shows(/Saved\./)).toBeTruthy();
    expect(shows(/could not be refreshed/)).toBeTruthy();
    // The page still holds the old entry; the confirmed one is shown.
    expect(current()).toBe('Current: 8');
    expect(server.edits()).toHaveLength(1);

    // A further edit starts from what was confirmed, not from the stale page.
    press('Edit');
    press('Save');
    expect(server.last().body).toEqual({ value: 8, expectedRevision: 2 });
  });

  it('retries only the read when asked to refresh', async () => {
    const { server, parent } = setUp(grant(3, 1));
    press('Edit');
    press('Save');
    parent.current = null;
    await answer(() => {
      server.last().answer(200, saved(grant(3, 2)));
    });
    parent.current = { entry: grant(3, 2) };
    await answer(() => {
      press('Refresh');
    });
    expect(absent(/could not be refreshed/)).toBe(true);
    expect([parent.reads, server.edits().length]).toEqual([2, 1]);
  });

  it('keeps its own token when the page reloads underneath a draft', () => {
    const { server, show } = setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    show(grant(5, 6));
    press('Save');
    expect(server.last().body).toEqual({ value: 8, expectedRevision: 1 });
  });

  it('keeps the draft after a rejection, and sends again only when asked', async () => {
    const { server } = setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    press('Save');
    await answer(() => {
      server.last().answer(503, refusal('storage_unavailable', notCommitted));
    });
    expect(screen.getByRole('alert').textContent).toContain('Not saved. Storage was unavailable.');
    expect(screen.getByLabelText('Value')).toHaveProperty('value', '8');
    expect(server.edits()).toHaveLength(1);
    press('Save');
    expect(server.edits()).toHaveLength(2);
    expect(server.last().body).toEqual({ value: 8, expectedRevision: 1 });
  });

  it('drops a draft when the subject changes', () => {
    const { show } = setUp(grant(3, 1));
    press('Edit');
    show(grant(4, 1), { kind: 'plan', id: 'enterprise' });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('sends the simulated identity chosen at the time', async () => {
    const { server } = setUp(grant(3, 1));
    await answer(() => {
      server.last().answer(200, { items: ['demo-admin-1'] });
    });
    type('Acting as (simulated)', 'demo-admin-1');
    press('Edit');
    press('Save');
    expect(server.last().headers['x-acting-as']).toBe('demo-admin-1');
  });
});

describe('a conflict', () => {
  async function conflicted(currentEntry: Entry | null, remove = false) {
    const set = setUp(grant(3, 1));
    if (remove) press('Remove grant');
    else {
      press('Edit');
      type('Value', '8');
    }
    press(remove ? 'Confirm removal' : 'Save');
    set.parent.current = { entry: currentEntry };
    await answer(() => {
      const details = { ...notCommitted, currentEntry };
      set.server.last().answer(409, refusal('revision_conflict', details));
    });
    return set;
  }

  it('shows the server’s entry beside the draft and resends nothing', async () => {
    const { server, parent } = await conflicted(grant(5, 4));
    const alert = screen.getByRole('alert').textContent;
    expect(alert).toContain('Now on the server: 5. Your draft: 8.');
    expect([server.edits().length, parent.reads]).toEqual([1, 1]);
    expect(signal()).toBe('1:null');
  });

  it('saves over the newer entry only after the person takes it', async () => {
    const { server } = await conflicted(grant(5, 4));
    press('Review my draft against this');
    expect(server.edits()).toHaveLength(1);
    expect(screen.getByLabelText('Value')).toHaveProperty('value', '8');
    press('Save');
    expect(server.last().body).toEqual({ value: 8, expectedRevision: 4 });
  });

  it('treats a vanished entry as an explicit new creation', async () => {
    const { server } = await conflicted(null);
    press('Review my draft as a new grant');
    press('Create grant');
    expect(server.last().body).toEqual({ value: 8, expectedRevision: null });
  });

  it('offers only to discard a removal of something already gone', async () => {
    await conflicted(null, true);
    expect(screen.queryByRole('button', { name: /Review/ })).toBeNull();
    press('Discard draft');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('an unknown outcome', () => {
  async function lost(reads: Entry | null | 'fail') {
    const set = setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    press('Save');
    set.parent.current = reads === 'fail' ? null : { entry: reads };
    await answer(() => {
      set.server.last().drop();
    });
    return set;
  }

  const history = {
    items: [
      {
        id: 4,
        at: '2026-12-14T10:00:00.000Z',
        actor: 'demo-admin-2',
        subjectKind: 'plan',
        subjectId: 'pro',
        capabilityKey: INTEGER.key,
        operation: 'update',
        before: { value: 3 },
        after: { value: 8 },
        reason: 'capacity',
      },
    ],
    nextBefore: null,
  };

  it('is never shown as saved, and reads the entry and history', async () => {
    const { server, parent } = await lost(grant(8, 2));
    expect(shows(/not known whether your change was saved/)).toBeTruthy();
    expect(absent(/Saved\./)).toBe(true);
    expect(parent.reads).toBe(1);
    expect(server.last()).toMatchObject({
      method: 'GET',
      url: '/v1/history?subjectKind=plan&subjectId=pro&limit=20',
    });
    await answer(() => {
      server.last().answer(200, history);
    });
    const alert = screen.getByRole('alert').textContent;
    expect(alert).toContain('Now on the server: 8');
    expect(alert).toContain('update to 8, demo-admin-2, “capacity”');
    expect(alert).toContain('does not prove');
    expect(server.edits()).toHaveLength(1);
    expect(signal()).toBe('1:null');
  });

  it('allows a new edit only on an explicit step, with the latest token', async () => {
    const { server } = await lost(grant(3, 1));
    await answer(() => {
      server.last().answer(200, { items: [], nextBefore: null });
    });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    press('Review my draft against this');
    press('Save');
    expect(server.edits()).toHaveLength(2);
    expect(server.last().body).toEqual({ value: 8, expectedRevision: 1 });
  });

  it('offers to check again, not to resend, while the server cannot be read', async () => {
    const { server, parent } = await lost('fail');
    await answer(() => {
      server.last().drop();
    });
    expect(shows(/could not be read/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Review|Save/ })).toBeNull();
    parent.current = { entry: grant(8, 2) };
    press('Check again');
    await answer(() => {
      server.last().drop();
    });
    expect(shows(/Recent history could not be read/)).toBeTruthy();
    expect(server.edits()).toHaveLength(1);
  });
});

describe('the keyboard', () => {
  it('moves into the form and back to the row', async () => {
    const { server } = setUp(grant(3, 1));
    const edit = screen.getByRole('button', { name: 'Edit' });
    edit.focus();
    fireEvent.click(edit);
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Value'));
    });
    press('Save');
    await answer(() => {
      server.last().answer(200, saved(grant(3, 1), false));
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }));
  });
});
