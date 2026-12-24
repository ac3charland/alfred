import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { makeCommAccount, makeCommMessage } from '@/lib/comms/fixtures';
import { renderWithProviders } from '@/lib/test-utils';
import type { CommAccount, CommMessage } from '@/lib/types';

import { CommsQueueView } from './comms-queue-view';

jest.mock('@/lib/api-client');

/**
 * The FYI shelf drawn as conversations: one row per email thread or iMessage burst, opened by
 * selecting it, walked into and out of with `j`/`k`. The grouping rule itself is pinned in
 * `lib/comms/conversations.test`; what is pinned here is how the view draws and drives it.
 */

const NOW = new Date(2026, 8, 9, 12, 0);
const GMAIL: CommAccount = makeCommAccount('RealPlay', {
  id: '00000000-0000-4000-8000-0000000000a1',
  last_seen_at: new Date(NOW.getTime() - 60 * 1000).toISOString(),
});

let sequence = 0;
/** A row, each one a minute older than the last built. */
function row(overrides: Partial<CommMessage> = {}): CommMessage {
  sequence += 1;
  return makeCommMessage(GMAIL.id, {
    id: `00000000-0000-4000-8000-00000000${String(sequence).padStart(4, '0')}`,
    judged_by: 'model',
    received_at: new Date(NOW.getTime() - sequence * 60 * 1000).toISOString(),
    ...overrides,
  });
}

/** A shelved reply on the potluck thread. */
function potluck(senderName: string, subject: string, overrides: Partial<CommMessage> = {}) {
  return row({
    tier: 'fyi',
    thread_key: 'potluck',
    sender_name: senderName,
    subject,
    ...overrides,
  });
}

function renderView(messages: CommMessage[]) {
  return renderWithProviders(<CommsQueueView now={NOW} />, {
    comms: { accounts: [GMAIL], messages },
  });
}

async function openShelf(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^FYI · / }));
}

function header(name: RegExp): HTMLElement {
  return screen.getByRole('button', { name });
}

/** The selected message row's own trigger, if a message (not a header) is selected. */
function selectedRow(): HTMLElement | undefined {
  return screen
    .queryAllByRole('button', { expanded: true })
    .find((element) => element.closest('[data-testid="comms-row"]') !== null);
}

beforeEach(() => {
  sequence = 0;
});

describe('CommsQueueView — the shelf as conversations', () => {
  it('collapses a thread into one row that counts its messages in prose, not a badge', async () => {
    const user = userEvent.setup();
    renderView([
      potluck('Dana Whitfield', 'Re: Saturday potluck — final headcount'),
      potluck('Lee Park', 'Re: Saturday potluck'),
      potluck('Dana Whitfield', 'Saturday potluck — who’s in?'),
      row({ tier: 'fyi', sender_name: 'Chase', subject: 'Your statement is ready' }),
    ]);

    await openShelf(user);

    // The shelf's own summary still counts messages.
    expect(screen.getByRole('button', { name: /FYI · 4 messages/ })).toBeInTheDocument();
    const conversations = screen.getAllByTestId('shelf-conversation');
    expect(conversations).toHaveLength(1);
    const thread = header(/Dana Whitfield, Lee Park, 3 messages/);
    expect(thread).toHaveAttribute('aria-expanded', 'false');
    expect(within(thread).getByText(/· RealPlay · 11:59 · 3 messages/)).toBeInTheDocument();
    expect(
      within(thread).getByText('Dana Whitfield: Re: Saturday potluck — final headcount'),
    ).toBeInTheDocument();
  });

  it('draws a conversation of one exactly as a shelf row', async () => {
    const user = userEvent.setup();
    renderView([row({ tier: 'fyi', sender_name: 'Chase', subject: 'Your statement is ready' })]);

    await openShelf(user);

    expect(screen.queryByTestId('shelf-conversation')).not.toBeInTheDocument();
    const only = screen.getByTestId('comms-row');
    expect(within(only).getByText('Chase')).toBeInTheDocument();
    expect(only).toHaveTextContent('Your statement is ready');
    expect(within(only).queryByText(/messages/)).not.toBeInTheDocument();
  });

  it('rolls its messages’ chips up onto the collapsed row, counted', async () => {
    const user = userEvent.setup();
    renderView([
      potluck('Dana', 'one', { judged_by: 'refusal' }),
      potluck('Lee', 'two', { judged_by: 'refusal', has_attachments: true, body: '' }),
      potluck('Ana', 'three'),
    ]);

    await openShelf(user);

    const chips = within(screen.getByTestId('conversation-markers'))
      .getAllByText(/./)
      .map((chip) => chip.textContent);
    expect(chips).toEqual(['Attachment · not read', 'Refused · 2']);
  });

  it('opens on a click, lists its messages as full rows newest first, and closes on a second', async () => {
    const user = userEvent.setup();
    renderView([potluck('Dana', 'newest'), potluck('Lee', 'middle'), potluck('Ana', 'oldest')]);
    await openShelf(user);

    await user.click(header(/, 3 messages$/));

    expect(header(/, 3 messages$/)).toHaveAttribute('aria-expanded', 'true');
    const inside = within(screen.getByTestId('shelf-conversation-collapse'));
    expect(inside.getAllByTestId('comms-row').map((element) => element.textContent)).toEqual([
      expect.stringContaining('newest'),
      expect.stringContaining('middle'),
      expect.stringContaining('oldest'),
    ]);

    await user.click(header(/, 3 messages$/));

    expect(header(/, 3 messages$/)).toHaveAttribute('aria-expanded', 'false');
  });
});

function walkFixture(): CommMessage[] {
  return [
    row({ tier: 'asap', ask: 'The queued one.' }),
    potluck('Dana', 'newest'),
    potluck('Lee', 'middle'),
    row({ tier: 'fyi', sender_name: 'Chase', subject: 'A single row' }),
  ];
}

function press(key: string) {
  fireEvent.keyDown(document, { key });
}

describe('CommsQueueView — walking a conversation', () => {
  it('steps onto the header (opening it), through its messages, and past it (closing it)', async () => {
    const user = userEvent.setup();
    renderView(walkFixture());
    await openShelf(user);

    press('j');
    expect(selectedRow()).toHaveTextContent('The queued one.');
    press('j');
    expect(header(/, 2 messages$/)).toHaveAttribute('aria-expanded', 'true');
    expect(selectedRow()).toBeUndefined();
    press('j');
    expect(selectedRow()).toHaveTextContent('newest');
    press('j');
    expect(selectedRow()).toHaveTextContent('middle');
    expect(header(/, 2 messages$/)).toHaveAttribute('aria-expanded', 'true');
    press('j');
    expect(selectedRow()).toHaveTextContent('A single row');
    expect(header(/, 2 messages$/)).toHaveAttribute('aria-expanded', 'false');

    // Back up lands on the header, which opens it again.
    press('k');
    expect(header(/, 2 messages$/)).toHaveAttribute('aria-expanded', 'true');
    expect(selectedRow()).toBeUndefined();

    press('Escape');
    expect(header(/, 2 messages$/)).toHaveAttribute('aria-expanded', 'false');
  });

  it('does nothing on a verb hotkey while the header is selected: verbs belong to messages', async () => {
    const user = userEvent.setup();
    renderView(walkFixture());
    await openShelf(user);
    await user.click(header(/, 2 messages$/));

    press('t');
    press('o');

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(header(/, 2 messages$/)).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('CommsQueueView — promoting out of a conversation', () => {
  it('moves just that message, and leaves a conversation of one as a plain row', async () => {
    const user = userEvent.setup();
    jest.mocked(api).changeCommTier.mockReturnValue(new Promise(() => {}));
    renderView([potluck('Dana', 'newest'), potluck('Lee', 'the one to promote')]);
    await openShelf(user);
    await user.click(header(/, 2 messages$/));

    // Lee's row is the older of the two, so it is drawn second inside the conversation.
    const [, promoted] = within(screen.getByTestId('shelf-conversation-collapse')).getAllByRole(
      'button',
      { expanded: false },
    );
    if (!promoted) throw new Error('no second row');
    await user.click(promoted);
    await user.click(screen.getByRole('button', { name: /Change tier/ }));
    await screen.findByRole('menu');
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    const collapsed = new Event('transitionend', { bubbles: true });
    Object.defineProperty(collapsed, 'propertyName', { value: 'grid-template-rows' });
    const leaving = selectedRow()?.closest('[data-testid="comms-row-collapse"]');
    if (!leaving) throw new Error('no selected row');
    fireEvent(leaving, collapsed);

    expect(
      await within(screen.getByRole('region', { name: 'Today' })).findAllByText(
        'the one to promote',
      ),
    ).not.toHaveLength(0);
    expect(screen.queryByTestId('shelf-conversation')).not.toBeInTheDocument();
    // The one left behind is drawn as a plain shelf row.
    const plain = screen
      .getAllByTestId('comms-row')
      .filter((element) => element.textContent.includes('newest'));
    expect(plain).toHaveLength(1);
  });
});
