// @vitest-environment jsdom
// M4-T06: order, cursors, refresh and safe text in the history panel.
import './dom';
import type { HistoryEntry } from '@solovis/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HistoryPanel } from '../src/history/history-panel';
import type { HistoryPanelProps } from '../src/history-contract';
import { fakeServer, refusal } from './server';

const PLAN = { kind: 'plan', id: 'pro' } as const;
const ACCOUNT = { kind: 'account', id: 'acct_1' } as const;
const URL = '/v1/history?subjectKind=plan&subjectId=pro&limit=20';

const change = (id: number, over: Record<string, unknown> = {}): HistoryEntry => ({
  id,
  at: '2026-12-14T15:04:05.678Z',
  actor: null,
  subjectKind: 'plan',
  subjectId: 'pro',
  capabilityKey: 'portfolios.max',
  operation: 'update',
  before: { value: id - 1 },
  after: { value: id },
  reason: null,
  ...over,
});
const page = (ids: number[], nextBefore: number | null = null) => ({
  items: ids.map((id) => change(id)),
  nextBefore,
});

const flush = async (run?: () => void) => {
  await act(async () => {
    run?.();
    await new Promise((settle) => setTimeout(settle, 0));
  });
};

async function shown(first: object, subject: HistoryPanelProps['subject'] = PLAN) {
  const server = fakeServer({ honourAbort: false });
  const view = render(<HistoryPanel subject={subject} refreshKey={0} />);
  await flush(() => {
    server.last().answer(200, first);
  });
  return {
    server,
    again: (refreshKey: number, at = subject) => {
      view.rerender(<HistoryPanel subject={at} refreshKey={refreshKey} />);
    },
    answer: (body: unknown, status = 200) =>
      flush(() => {
        server.last().answer(status, body);
      }),
  };
}

const items = () => screen.queryAllByRole('listitem').map((item) => item.textContent);
const ids = () => items().map((item) => Number(/→ (\d+?)(?=2026-)/.exec(item)?.[1]));
const press = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
};
const older = () => screen.getByRole('button', { name: /older/ });

describe('the history panel', () => {
  it('asks for the newest changes to this subject only', async () => {
    const { server } = await shown(page([]));
    expect(server.sent.map((request) => request.url)).toEqual([URL]);
    expect(screen.getByText('No changes have been made here.')).toBeTruthy();
  });

  it('shows operation, before and after, UTC time, simulated actor and reason', async () => {
    await shown({
      items: [
        change(3, { operation: 'delete', before: { value: 0 }, after: null }),
        change(2, { actor: 'demo-admin-1', reason: 'capacity' }),
        change(1, { operation: 'create', before: null, after: { value: 1 } }),
      ],
      nextBefore: null,
    });
    const [removed, changed, created] = items();
    expect(removed).toContain('Removed portfolios.max: 0 → Not granted');
    expect(removed).toContain('2026-12-14 15:04:05 UTC, no identity given');
    expect(changed).toContain('Changed portfolios.max: 1 → 2');
    expect(changed).toContain('demo-admin-1 (simulated)');
    expect(changed).toContain('Reason: capacity');
    expect(created).toContain('Created portfolios.max: Not granted → 1');
    expect(screen.getByRole('status').textContent).toBe('3 changes shown');
  });

  it('words an account’s overrides, including revocation', async () => {
    const base = { subjectKind: 'account', subjectId: 'acct_1' };
    await shown(
      {
        items: [
          change(1, {
            ...base,
            operation: 'create',
            before: null,
            after: { effect: 'revoke' },
          }),
        ],
        nextBefore: null,
      },
      ACCOUNT,
    );
    expect(items()[0]).toContain('No override (plan applies) → Revoked');
  });

  it('renders a reason as the text it is', async () => {
    const reason = '<img src=x onerror=alert(1)> <script>alert(2)</script>';
    await shown({ items: [change(1, { reason })], nextBefore: null });
    expect(items()[0]).toContain(reason);
    expect(document.querySelector('img, script')).toBeNull();
    expect(document.querySelector('bdi')?.textContent).toBe(reason);
    // Its own block: line breaks in it stay inside the marked quotation.
    expect(document.querySelector('bdi')?.className).toContain('border-l-4');
    expect(document.querySelector('bdi')?.className).toContain('block');
  });

  it('adds older pages below, by cursor, one request at a time', async () => {
    const { server, answer } = await shown(page([5, 4], 4));
    const button = older();
    button.focus();
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    fireEvent.click(button);
    expect(server.sent).toHaveLength(2);
    // Never `disabled`: a browser would move the keyboard away.
    expect(button).toHaveProperty('disabled', false);
    expect(server.last().url).toBe(`${URL}&before=4`);
    expect(screen.getByRole('status').textContent).toBe('Loading older changes');
    await answer(page([3, 2], 2));
    expect(ids()).toEqual([5, 4, 3, 2]);
    press('Load older changes');
    expect(server.last().url).toBe(`${URL}&before=2`);
    await answer(page([1]));
    expect(ids()).toEqual([5, 4, 3, 2, 1]);
    // Nothing older: the same button stays, says so and asks for nothing.
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toBe('No older changes');
    expect(button).toHaveProperty('disabled', false);
    fireEvent.click(button);
    expect(server.sent).toHaveLength(3);
  });

  it('keeps what it has when an older page fails, and can try again', async () => {
    const { server, answer } = await shown(page([5], 5));
    press('Load older changes');
    await answer(refusal('storage_unavailable'), 503);
    expect(screen.getByRole('alert').textContent).toContain('Could not load older changes');
    expect(ids()).toEqual([5]);
    press('Load older changes');
    expect(server.last().url).toBe(`${URL}&before=5`);
    await answer(page([4]));
    expect(ids()).toEqual([5, 4]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the older pages already loaded when a later one fails', async () => {
    const { answer } = await shown(page([5], 5));
    press('Load older changes');
    await answer(page([4], 4));
    press('Load older changes');
    await answer(refusal('storage_unavailable'), 503);
    expect(ids()).toEqual([5, 4]);
  });

  it('says that it is refreshing, and when it last read, even if nothing is new', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime('2026-12-14T16:00:00.000Z');
    const { answer } = await shown(page([5]));
    expect(screen.getByText('Checked at', { exact: false }).textContent).toBe(
      'Checked at 16:00:00 UTC',
    );
    press('Refresh history');
    expect(screen.getByRole('status').textContent).toBe('Refreshing history');
    vi.setSystemTime('2026-12-14T16:05:00.000Z');
    await answer(page([5]));
    expect(screen.getByRole('status').textContent).toBe('1 change shown');
    expect(screen.getByText('Checked at', { exact: false }).textContent).toBe(
      'Checked at 16:05:00 UTC',
    );
  });

  it('drops an overtaken older page quietly when abort did nothing', async () => {
    const { server, again, answer } = await shown(page([5], 5));
    press('Load older changes');
    const late = server.last();
    again(1);
    await answer(page([9], 9));
    press('Load older changes');
    await answer(page([8]));
    // Node reports an unhandled rejection as a failure of the run.
    await flush(() => {
      late.answer(200, page([4]));
    });
    expect(ids()).toEqual([9, 8]);
  });

  it('reads from the newest again after a change, dropping older pages', async () => {
    const { server, again, answer } = await shown(page([5], 5));
    press('Load older changes');
    await answer(page([4], 4));
    again(1);
    expect(server.last().url).toBe(URL);
    await answer(page([6], 6));
    expect(ids()).toEqual([6]);
    press('Load older changes');
    expect(server.last().url).toBe(`${URL}&before=6`);
  });

  it('ignores an older page that arrives after the newest was read again', async () => {
    const { server, again, answer } = await shown(page([5], 5));
    press('Load older changes');
    const late = server.last();
    again(1);
    await answer(page([9], 9));
    await flush(() => {
      late.answer(200, page([4]));
    });
    expect(ids()).toEqual([9]);
    press('Load older changes');
    expect(server.last().url).toBe(`${URL}&before=9`);
  });

  it('does not let a late older page disturb the next one being loaded', async () => {
    const { server, again, answer } = await shown(page([5], 5));
    press('Load older changes');
    const late = server.last();
    again(1);
    await answer(page([9], 9));
    press('Load older changes');
    const wanted = server.last();
    await flush(() => {
      late.answer(200, page([4]));
    });
    await flush(() => {
      wanted.answer(200, page([8]));
    });
    expect(ids()).toEqual([9, 8]);
  });

  it('starts over for another subject', async () => {
    const { server, again, answer } = await shown(page([5], 5));
    press('Load older changes');
    const late = server.last();
    again(0, { kind: 'plan', id: 'free' });
    expect(items()).toEqual([]);
    await answer(page([2]));
    await flush(() => {
      late.answer(200, page([4]));
    });
    expect(ids()).toEqual([2]);
  });

  it('keeps the list when a refresh fails', async () => {
    const { server, answer } = await shown(page([5]));
    press('Refresh history');
    expect(server.last().url).toBe(URL);
    await answer(refusal('storage_unavailable'), 503);
    expect(screen.getByRole('alert').textContent).toContain('Could not refresh history');
    expect(ids()).toEqual([5]);
  });

  it('offers a retry when nothing could be read', async () => {
    const server = fakeServer();
    render(<HistoryPanel subject={PLAN} refreshKey={0} />);
    await flush(() => {
      server.last().drop();
    });
    expect(screen.getByRole('alert').textContent).toContain('could not be reached');
    press('Try again');
    expect(server.sent).toHaveLength(2);
  });
});
