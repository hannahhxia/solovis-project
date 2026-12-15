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
const saved = (entry: Entry | null, changed = true) => ({
  changed,
  entry,
  policyRevision: changed ? (entry?.revision ?? 9) : 9,
});
const notCommitted = { outcome: 'not_committed' };

function Signal() {
  const { count, revision } = usePolicyChanges();
  return <output data-testid="signal">{`${String(count)}:${String(revision)}`}</output>;
}

/** The server's entry as a re-read would return it, or `null` when reads fail. */
interface Parent {
  current: { entry: Entry | null } | null;
  reads: number;
  /** When set, a read throws, or waits to be released. */
  broken?: boolean;
  held?: (() => void)[];
}

async function setUp(
  entry: Entry | null,
  {
    capability = INTEGER,
    target = PLAN,
    actors = ['demo-admin-1'],
  }: { capability?: Capability; target?: Target; actors?: string[] | null } = {},
) {
  const server = fakeServer();
  const parent: Parent = { current: { entry }, reads: 0 };
  const refresh = () => {
    parent.reads += 1;
    if (parent.broken === true) return Promise.reject(new Error('cannot map'));
    const now = () =>
      parent.current === null
        ? ({ ok: false } as const)
        : ({ ok: true, entry: parent.current.entry } as const);
    const { held } = parent;
    if (held === undefined) return Promise.resolve(now());
    return new Promise<ReturnType<typeof now>>((done) => {
      held.push(() => {
        done(now());
      });
    });
  };
  let version = 1;
  const tree = (shown: Entry | null, at: Target) => (
    <IdentityProvider>
      <PolicyChangesProvider>
        <IdentityPicker />
        <Signal />
        <EntryEditor
          capability={capability}
          target={at}
          entry={shown}
          version={version}
          refresh={refresh}
        />
      </PolicyChangesProvider>
    </IdentityProvider>
  );
  const view = render(tree(entry, target));
  if (actors !== null) {
    await act(async () => {
      server.last().answer(200, { items: actors });
      await new Promise((settle) => setTimeout(settle, 0));
    });
  }
  return {
    server,
    parent,
    /** As after a good read by the page. */
    show: (shown: Entry | null, at = target) => {
      version += 1;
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
const current = () => screen.getByText(/^(Current|Last read) value:/).textContent;
const signal = () => screen.getByTestId('signal').textContent;

describe('typed values', () => {
  it.each(['', ' 5', '-1', '1.5', '01', '1e3', 'five', '9007199254740992'])(
    'sends nothing for the integer "%s"',
    async (text) => {
      const { server } = await setUp(grant(3, 1));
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
  ])('sends %s as the number it is', async (text, value) => {
    const { server } = await setUp(grant(3, 4));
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

  it('shows zero as a value, not as absent', async () => {
    await setUp(grant(0, 1));
    expect(current()).toBe('Current value: 0');
  });

  it('creates a boolean grant as true, expecting no entry', async () => {
    const { server } = await setUp(null, { capability: BOOLEAN });
    press('Add grant');
    press('Create grant');
    expect(server.last().body).toEqual({ value: true, expectedRevision: null });
  });

  it('offers no Edit for a plan’s boolean grant, only its removal', async () => {
    const granted: Entry = { capabilityKey: BOOLEAN.key, value: true, revision: 1 };
    await setUp(granted, { capability: BOOLEAN });
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove grant' })).toBeTruthy();
  });

  it('keeps Edit for a boolean override, which can change to a revoke', async () => {
    const override: Entry = {
      capabilityKey: BOOLEAN.key,
      effect: 'grant',
      value: true,
      revision: 1,
    };
    await setUp(override, { capability: BOOLEAN, target: ACCOUNT });
    press('Edit');
    expect(screen.getByLabelText('Override')).toBeTruthy();
  });

  it('takes an enum from the catalog only, and requires a choice', async () => {
    const { server } = await setUp(null, { capability: ENUM });
    press('Add grant');
    press('Create grant');
    expect(server.edits()).toHaveLength(0);
    type('Value', 'phone');
    press('Create grant');
    expect(server.last().body).toEqual({ value: 'phone', expectedRevision: null });
  });

  it('revokes an override with no value', async () => {
    const { server } = await setUp(null, { target: ACCOUNT });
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

  it('omits a blank reason, trims one, and refuses a long one', async () => {
    const { server } = await setUp(grant(3, 1));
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
  it('removes only after confirmation, with the token', async () => {
    const { server } = await setUp(grant(3, 4));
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

  it('cannot be submitted twice while pending', async () => {
    const { server } = await setUp(grant(3, 1));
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
    const { server, parent, show } = await setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    press('Save');
    parent.current = { entry: grant(8, 2) };
    await answer(() => {
      server.last().answer(200, saved(grant(8, 2)));
    });
    show(grant(8, 2));
    expect(shows(/Saved\./)).toBeTruthy();
    expect(current()).toBe('Current value: 8');
    expect(parent.reads).toBe(1);
    expect(signal()).toBe('1:2');
  });

  it('announces nothing when nothing changed', async () => {
    const { server } = await setUp(grant(3, 1));
    press('Edit');
    press('Save');
    await answer(() => {
      server.last().answer(200, saved(grant(3, 1), false));
    });
    expect(shows(/Nothing to change/)).toBeTruthy();
    expect(signal()).toBe('0:null');
  });

  it('keeps a confirmed save apart from a failed refresh', async () => {
    const { server, parent } = await setUp(grant(3, 1));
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
    expect(current()).toBe('Current value: 8');
    expect(server.edits()).toHaveLength(1);

    // A further edit starts from what was confirmed, not from the stale page.
    press('Edit');
    press('Save');
    expect(server.last().body).toEqual({ value: 8, expectedRevision: 2 });
  });

  it('retries only the read when asked to refresh', async () => {
    const { server, parent } = await setUp(grant(3, 1));
    press('Edit');
    type('Value', '4');
    press('Save');
    parent.current = null;
    await answer(() => {
      server.last().answer(200, saved(grant(4, 2)));
    });
    parent.current = { entry: grant(4, 2) };
    await answer(() => {
      press('Refresh');
    });
    expect(absent(/could not be refreshed/)).toBe(true);
    expect([parent.reads, server.edits().length]).toEqual([2, 1]);
  });

  it('keeps its own token when the page reloads underneath a draft', async () => {
    const { server, show } = await setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    show(grant(5, 6));
    press('Save');
    expect(server.last().body).toEqual({ value: 8, expectedRevision: 1 });
  });

  it('keeps the draft after a rejection, and sends again only when asked', async () => {
    const { server } = await setUp(grant(3, 1));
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

  it('drops a draft when the subject changes', async () => {
    const { show } = await setUp(grant(3, 1));
    press('Edit');
    show(grant(4, 1), { kind: 'plan', id: 'enterprise' });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it.each([
    ['the first configured identity until one is chosen', undefined, 'demo-admin-1'],
    ['the identity chosen at the time', 'demo-admin-2', 'demo-admin-2'],
  ])('sends %s', async (_name, choice, sent) => {
    const { server } = await setUp(grant(3, 1), { actors: ['demo-admin-1', 'demo-admin-2'] });
    if (choice !== undefined) type('Admin:', choice);
    press('Edit');
    press('Save');
    expect(server.last().headers['x-acting-as']).toBe(sent);
  });

  it('holds saving until the identity list loads, and offers to ask again', async () => {
    const { server } = await setUp(grant(3, 1), { actors: null });
    press('Edit');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toHaveProperty('disabled', true);
    fireEvent.submit(save);
    expect(server.edits()).toEqual([]);
    await answer(() => {
      server.last().answer(503, { error: 'x' });
    });
    press('Try again');
    await answer(() => {
      server.last().answer(200, { items: ['demo-admin-1'] });
    });
    expect(save).toHaveProperty('disabled', false);
  });
});

describe('when the page cannot be read again', () => {
  it('goes on showing the confirmed value after another edit is cancelled', async () => {
    const { server, parent } = await setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    press('Save');
    parent.current = null;
    await answer(() => {
      server.last().answer(200, saved(grant(8, 2)));
    });
    press('Edit');
    expect(current()).toBe('Current value: 8');
    press('Cancel');
    expect(current()).toBe('Current value: 8');
  });

  it('does not bring back a removed entry', async () => {
    const { server, parent } = await setUp(grant(3, 1));
    press('Remove grant');
    press('Confirm removal');
    parent.current = null;
    await answer(() => {
      server.last().answer(200, saved(null));
    });
    press('Add grant');
    press('Cancel');
    expect(current()).toBe('Current value: Not granted');
  });

  it('yields to a newer entry from the page', async () => {
    const { server, parent, show } = await setUp(grant(3, 1));
    press('Edit');
    type('Value', '8');
    press('Save');
    parent.current = null;
    await answer(() => {
      server.last().answer(200, saved(grant(8, 2)));
    });
    show(grant(9, 3));
    expect(current()).toBe('Current value: 9');
    expect(absent(/could not be refreshed/)).toBe(true);
  });

  async function createdButNotReread() {
    const set = await setUp(null);
    press('Add grant');
    type('Value', '8');
    press('Create grant');
    set.parent.current = null;
    await answer(() => {
      set.server.last().answer(201, saved(grant(8, 2)));
    });
    expect(current()).toBe('Current value: 8');
    return set;
  }

  it('tells a later read of "no entry" from the one before the save', async () => {
    const { show } = await createdButNotReread();
    show(null);
    expect(current()).toBe('Current value: Not granted');
  });

  it('does not bring a confirmed value back once the page has read past it', async () => {
    const { show } = await createdButNotReread();
    show(grant(9, 3));
    show(null);
    expect(current()).toBe('Current value: Not granted');
  });

  it('doubts the newest value, not the one from when Save was pressed', async () => {
    const { server, parent, show } = await setUp(grant(3, 1));
    press('Edit');
    press('Save');
    show(grant(5, 4));
    parent.current = null;
    await answer(() => {
      server.last().drop();
    });
    await answer(() => {
      server.last().drop();
    });
    press('Discard draft');
    expect(current()).toBe('Last read value: 5 (may be out of date)');
  });

  it('shows what a conflict reported, also after discarding', async () => {
    const { server, parent } = await setUp(grant(3, 1));
    press('Edit');
    press('Save');
    parent.current = null;
    await answer(() => {
      const details = { ...notCommitted, currentEntry: grant(5, 4) };
      server.last().answer(409, refusal('revision_conflict', details));
    });
    press('Discard draft');
    expect(current()).toBe('Current value: 5');
  });

  it('calls the value doubtful after an unknown outcome, until it is read', async () => {
    const { server, parent } = await setUp(grant(3, 1));
    press('Edit');
    press('Save');
    parent.current = null;
    await answer(() => {
      server.last().drop();
    });
    await answer(() => {
      server.last().drop();
    });
    press('Discard draft');
    expect(current()).toBe('Last read value: 3 (may be out of date)');
    parent.current = { entry: grant(3, 1) };
    const again = screen.getByRole('button', { name: 'Read again' });
    again.focus();
    await answer(() => {
      fireEvent.click(again);
    });
    expect(current()).toBe('Current value: 3');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }));
    expect(server.edits()).toHaveLength(1);
  });

  it('is not stranded by a read that throws', async () => {
    const { server, parent } = await setUp(grant(3, 1));
    press('Edit');
    screen.getByRole('button', { name: 'Save' }).focus();
    press('Save');
    parent.broken = true;
    await answer(() => {
      server.last().drop();
    });
    await answer(() => {
      server.last().drop();
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Check again' }));
  });

  it('does not let an earlier save’s read speak for a later one', async () => {
    const { server, parent } = await setUp(grant(3, 1));
    const held: (() => void)[] = [];
    parent.held = held;
    press('Edit');
    type('Value', '8');
    press('Save');
    await answer(() => {
      server.last().answer(200, saved(grant(8, 2)));
    });
    press('Edit');
    type('Value', '9');
    press('Save');
    await answer(() => {
      server.last().answer(200, saved(grant(9, 3)));
    });
    await answer(() => {
      held[0]?.();
    });
    expect(current()).toBe('Current value: 9');
    parent.current = null;
    await answer(() => {
      held[1]?.();
    });
    expect(current()).toBe('Current value: 9');
    expect(shows(/could not be refreshed/)).toBeTruthy();
  });

  it('keeps a later save’s failed refresh when an earlier read then succeeds', async () => {
    const { server, parent } = await setUp(grant(3, 1));
    const held: (() => void)[] = [];
    parent.held = held;
    for (const value of [8, 9]) {
      press('Edit');
      type('Value', String(value));
      press('Save');
      await answer(() => {
        server.last().answer(200, saved(grant(value, value)));
      });
    }
    parent.current = null;
    await answer(() => {
      held[1]?.();
    });
    parent.current = { entry: grant(8, 8) };
    await answer(() => {
      held[0]?.();
    });
    expect(shows(/could not be refreshed/)).toBeTruthy();
  });

  it('keeps a removal’s reason', async () => {
    const { server } = await setUp(grant(3, 4));
    press('Remove grant');
    type('Reason (optional)', 'no longer sold');
    press('Confirm removal');
    expect(server.last().body).toEqual({ expectedRevision: 4, reason: 'no longer sold' });
  });
});

describe('the change signal', () => {
  it('never goes back to an older revision', async () => {
    const { server, show } = await setUp(grant(3, 1));
    for (const revision of [9, 7]) {
      // Different entries can receive acknowledgements in the opposite order.
      show(grant(3, 1));
      press('Edit');
      type('Value', String(revision));
      press('Save');
      await answer(() => {
        server.last().answer(200, saved(grant(revision, revision)));
      });
    }
    expect(signal()).toBe('2:9');
  });
});

describe('a conflict', () => {
  async function conflicted(currentEntry: Entry | null, remove = false) {
    const set = await setUp(grant(3, 1));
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
    set.show(currentEntry);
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
    const set = await setUp(grant(3, 1));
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
    const { server } = await setUp(grant(3, 1));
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
