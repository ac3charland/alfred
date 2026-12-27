import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { makeReaderPost, resetReaderFixtureClock } from '@/lib/reader/fixtures';
import { useReaderPosts } from '@/lib/stores/reader-store';
import type { FurtherReadingSendResult, ReaderPostListItem } from '@/lib/types';

import { FurtherReading } from './further-reading';
import { renderReader } from './test-helpers';

jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client'),
  sendFurtherReading: jest.fn(),
}));
const mockApi = jest.mocked(api);

const POST_ID = '11111111-1111-4111-8111-111111111111';
const ITEMS = [
  { url: 'https://example.com/gap', title: 'The sim-to-real gap', note: 'The lead paper.' },
  { url: 'https://example.com/reply', title: 'A sceptic’s reply', note: 'The counter-argument.' },
  { url: 'https://example.com/notes', title: 'FoldBench notes', note: 'The eval itself.' },
];
const [GAP = '', REPLY = '', NOTES = ''] = ITEMS.map((item) => item.url);

function post(sentReader: string[] = [], sentInstapaper: string[] = []): ReaderPostListItem {
  const {
    text: _text,
    html: _html,
    ...row
  } = makeReaderPost('00000000-0000-4000-8000-000000000001', {
    id: POST_ID,
    further_sent_reader: sentReader,
    further_sent_instapaper: sentInstapaper,
  });
  return row;
}

function Live() {
  const row = useReaderPosts().find((candidate) => candidate.id === POST_ID);
  if (row === undefined) return null;
  return (
    <FurtherReading
      postId={row.id}
      items={ITEMS}
      sentReader={row.further_sent_reader}
      sentInstapaper={row.further_sent_instapaper}
    />
  );
}

function renderList(row: ReaderPostListItem = post(), instapaperConfigured = true) {
  return renderReader(<Live />, [row], undefined, { instapaperConfigured });
}

function box(title: string): HTMLElement {
  return screen.getByRole('checkbox', { name: new RegExp(title) });
}

function button(name: string | RegExp): HTMLElement {
  return screen.getByRole('button', { name });
}

function queryBar(): HTMLElement | null {
  return screen.queryByRole('group', { name: 'Selected links' });
}

beforeEach(() => {
  resetReaderFixtureClock();
  jest.clearAllMocks();
});

describe('FurtherReading — picking', () => {
  it('draws each item unticked, with its note and an open link outside the checkbox', () => {
    renderList();

    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(box('The sim-to-real gap')).toHaveTextContent('The lead paper.');
    const link = screen.getByRole('link', { name: 'Open The sim-to-real gap' });
    expect(link).toHaveAttribute('href', GAP);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(box('The sim-to-real gap')).not.toContainElement(link);
    expect(queryBar()).not.toBeInTheDocument();
  });

  it('toggles on Space and not on Enter', async () => {
    const user = userEvent.setup();
    renderList();
    box('The sim-to-real gap').focus();

    await user.keyboard('{Enter}');
    expect(box('The sim-to-real gap')).toHaveAttribute('aria-checked', 'false');
    await user.keyboard(' ');
    expect(box('The sim-to-real gap')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('Select all ticks only unsent items; Deselect all and Clear untick', async () => {
    const user = userEvent.setup();
    renderList(post([GAP]));

    await user.click(button('Select all Further reading'));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await user.click(button('Deselect all Further reading'));
    expect(queryBar()).not.toBeInTheDocument();
    await user.click(box('FoldBench notes'));
    await user.click(button('Clear'));
    expect(box('FoldBench notes')).toHaveAttribute('aria-checked', 'false');
  });
});

describe('FurtherReading — sent items', () => {
  it('reads In Reader or In Instapaper, can’t be ticked, and keeps its open link', () => {
    renderList(post([GAP], [NOTES]));

    expect(screen.getByText('In Reader')).toHaveClass('text-accent-green');
    expect(screen.getByText('In Instapaper')).toHaveClass('text-muted-foreground');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Open The sim-to-real gap' })).toBeInTheDocument();
  });

  it('shows In Reader for a link sent both ways, and All sent once none are left', () => {
    renderList(post([GAP, REPLY, NOTES], [GAP]));

    expect(screen.getAllByText('In Reader')).toHaveLength(3);
    expect(screen.queryByText('In Instapaper')).not.toBeInTheDocument();
    expect(screen.getByText('All sent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Select all/ })).not.toBeInTheDocument();
  });
});

describe('FurtherReading — sending', () => {
  it.each([
    ['Send to Reader', 'reader'],
    ['Send to Instapaper', 'instapaper'],
  ] as const)('%s sends the ticked links, then marks them', async (name, destination) => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockResolvedValue({
      post: destination === 'reader' ? post([GAP, REPLY]) : post([], [GAP, REPLY]),
      unsent: [],
    });
    renderList();

    await user.click(box('The sim-to-real gap'));
    await user.click(box('A sceptic’s reply'));
    await user.click(button(name));

    expect(mockApi.sendFurtherReading).toHaveBeenCalledWith(POST_ID, {
      destination,
      urls: [GAP, REPLY],
    });
    expect(await screen.findAllByText(/^In (Reader|Instapaper)$/)).toHaveLength(2);
    expect(queryBar()).not.toBeInTheDocument();
  });

  it('disables every control while a send is in flight, the pressed one reading Sending…', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockReturnValue(new Promise<FurtherReadingSendResult>(() => {}));
    renderList();

    await user.click(box('The sim-to-real gap'));
    await user.click(button('Send to Reader'));

    expect(button(/Sending…/)).toBeDisabled();
    for (const name of ['Send to Instapaper', 'Clear']) expect(button(name)).toBeDisabled();
    expect(button(/all Further reading/)).toBeDisabled();
    for (const checkbox of screen.getAllByRole('checkbox')) expect(checkbox).toBeDisabled();
  });

  it('keeps the unsent ticked after a partial send, and toasts it', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockResolvedValue({
      post: post([GAP]),
      unsent: [REPLY],
      detail: "Instapaper didn't answer",
    });
    renderList();

    await user.click(box('The sim-to-real gap'));
    await user.click(box('A sceptic’s reply'));
    await user.click(button('Send to Reader'));

    expect(
      await screen.findByText("Sent 1 of 2 to Reader — Instapaper didn't answer for the other"),
    ).toBeInTheDocument();
    expect(box('A sceptic’s reply')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('keeps the ticks when nothing was sent', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockRejectedValue(new api.ApiError('Request failed', 502, 'Nope'));
    renderList();

    await user.click(box('FoldBench notes'));
    await user.click(button('Send to Instapaper'));

    expect(await screen.findByText('Nope')).toBeInTheDocument();
    await waitFor(() => {
      expect(box('FoldBench notes')).toBeEnabled();
    });
    expect(box('FoldBench notes')).toHaveAttribute('aria-checked', 'true');
  });
});

describe('FurtherReading — no Instapaper', () => {
  it('is a plain list of links, with no ticks and no bar', () => {
    renderList(post(), false);

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'The sim-to-real gap' })).toHaveAttribute('href', GAP);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('— The lead paper.');
  });
});
