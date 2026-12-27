import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import {
  makeFurtherReading,
  makeReaderOverview,
  makeReaderPost,
  resetReaderFixtureClock,
} from '@/lib/reader/fixtures';
import { useReaderPosts } from '@/lib/stores/reader-store';
import type { FurtherReadingSendResult, ReaderPostListItem } from '@/lib/types';

import { FurtherReading } from './further-reading';
import { renderReader } from './test-helpers';

// A partial mock: the send is stubbed, but `ApiError` stays the real class, since the store
// quotes the route's own sentence from it.
jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client'),
  sendFurtherReading: jest.fn(),
}));
const mockApi = jest.mocked(api);

const POST_ID = '11111111-1111-4111-8111-111111111111';
const PIECES = makeFurtherReading();
const [GAP, TRANSFER, FOLDBENCH, SCEPTIC] = PIECES.map((piece) => piece.url) as [
  string,
  string,
  string,
  string,
];
const [GAP_TITLE, TRANSFER_TITLE, FOLDBENCH_TITLE] = PIECES.map((piece) => piece.title) as [
  string,
  string,
  string,
];

interface Sent {
  reader?: string[];
  instapaper?: string[];
}

function post({ reader = [], instapaper = [] }: Sent = {}): ReaderPostListItem {
  const { text: _text, ...row } = makeReaderPost('pub-1', {
    id: POST_ID,
    summary_state: 'done',
    overview: makeReaderOverview({ further_reading: PIECES }),
    further_sent_reader: reader,
    further_sent_instapaper: instapaper,
  });
  return row;
}

/** The section as the overview mounts it: fed from the store, so a reconciled send redraws it. */
function LiveSection() {
  const row = useReaderPosts().find((candidate) => candidate.id === POST_ID);
  if (row === undefined) return null;
  return (
    <FurtherReading
      postId={row.id}
      items={PIECES}
      sentToReader={row.further_sent_reader}
      sentToInstapaper={row.further_sent_instapaper}
    />
  );
}

function renderSection(sent: Sent = {}, instapaperConfigured = true) {
  return renderReader(<LiveSection />, [post(sent)], undefined, { instapaperConfigured });
}

/** A landed send: the row with these marks, and nothing left unsent. */
function landed(sent: Sent, unsent: string[] = []): FurtherReadingSendResult {
  return {
    post: post(sent),
    unsent,
    ...(unsent.length === 0 ? {} : { detail: "Instapaper didn't answer" }),
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** One item's checkbox, named by its title and note together. */
function tick(title: string): HTMLElement {
  return screen.getByRole('checkbox', { name: new RegExp(title) });
}

function bar(): HTMLElement {
  return screen.getByRole('group', { name: 'Selected links' });
}

function queryBar(): HTMLElement | null {
  return screen.queryByRole('group', { name: 'Selected links' });
}

function button(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

/** The list row an item's title sits in. */
function rowOf(title: string): HTMLElement {
  const row = screen.getByText(title).closest('li');
  if (row === null) throw new Error(`no row for ${title}`);
  return row;
}

beforeEach(() => {
  resetReaderFixtureClock();
  jest.clearAllMocks();
});

describe('FurtherReading — the checklist', () => {
  it('heads the section and draws each item’s title and note, unticked', () => {
    renderSection();

    expect(screen.getByRole('heading', { level: 3, name: 'Further reading' })).toBeInTheDocument();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(4);
    expect(boxes.map((box) => box.getAttribute('aria-checked'))).toEqual(
      Array.from({ length: 4 }, () => 'false'),
    );
    expect(tick(GAP_TITLE)).toHaveTextContent(PIECES[0]?.note ?? '');
    expect(queryBar()).not.toBeInTheDocument();
  });

  it('gives each item an open link in a new tab, outside its checkbox', () => {
    renderSection();

    const link = screen.getByRole('link', { name: `Open ${GAP_TITLE}` });
    expect(link).toHaveAttribute('href', GAP);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link.closest('[role="checkbox"]')).toBeNull();
  });

  it('ticks on a click and on Space, and ignores Enter', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(tick(GAP_TITLE));
    expect(tick(GAP_TITLE)).toHaveAttribute('aria-checked', 'true');

    tick(TRANSFER_TITLE).focus();
    await user.keyboard('{Enter}');
    expect(tick(TRANSFER_TITLE)).toHaveAttribute('aria-checked', 'false');
    await user.keyboard(' ');
    expect(tick(TRANSFER_TITLE)).toHaveAttribute('aria-checked', 'true');

    expect(within(bar()).getByText('2 selected')).toBeInTheDocument();
  });

  it('offers both sends and Clear once something is ticked', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(tick(GAP_TITLE));

    expect(within(bar()).getByRole('button', { name: 'Send to Reader' })).toBeEnabled();
    expect(within(bar()).getByRole('button', { name: 'Send to Instapaper' })).toBeEnabled();
    await user.click(within(bar()).getByRole('button', { name: 'Clear' }));
    expect(queryBar()).not.toBeInTheDocument();
    expect(tick(GAP_TITLE)).toHaveAttribute('aria-checked', 'false');
  });

  it('selects only the unsent items, and deselects them', async () => {
    const user = userEvent.setup();
    renderSection({ reader: [GAP], instapaper: [FOLDBENCH] });

    await user.click(button('Select all Further reading'));
    expect(within(bar()).getByText('2 selected')).toBeInTheDocument();

    await user.click(button('Deselect all Further reading'));
    expect(queryBar()).not.toBeInTheDocument();
  });
});

describe('FurtherReading — sent items', () => {
  it('marks where each went and takes it out of the ticking, keeping its open link', () => {
    renderSection({ reader: [GAP], instapaper: [FOLDBENCH] });

    expect(rowOf(GAP_TITLE)).toHaveTextContent('In Reader');
    expect(rowOf(FOLDBENCH_TITLE)).toHaveTextContent('In Instapaper');
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.getByRole('link', { name: `Open ${GAP_TITLE}` })).toBeInTheDocument();
    expect(within(rowOf(GAP_TITLE)).getByText('In Reader')).toHaveClass('text-accent-green');
    expect(within(rowOf(FOLDBENCH_TITLE)).getByText('In Instapaper')).not.toHaveClass(
      'text-accent-green',
    );
  });

  it('reads a link in both as In Reader', () => {
    renderSection({ reader: [GAP], instapaper: [GAP] });

    expect(rowOf(GAP_TITLE)).toHaveTextContent('In Reader');
    expect(rowOf(GAP_TITLE)).not.toHaveTextContent('In Instapaper');
  });

  it('says All sent once nothing is left to tick', () => {
    renderSection({ reader: [GAP, TRANSFER], instapaper: [FOLDBENCH, SCEPTIC] });

    expect(screen.getByText('All sent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Select all/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('FurtherReading — sending', () => {
  it.each([
    ['Send to Reader', 'reader' as const],
    ['Send to Instapaper', 'instapaper' as const],
  ])('%s sends the ticked links, marks them and clears the ticks', async (label, destination) => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockResolvedValue(landed({ [destination]: [GAP, FOLDBENCH] }));
    renderSection();

    await user.click(tick(FOLDBENCH_TITLE));
    await user.click(tick(GAP_TITLE));
    await user.click(button(label));

    // In the order the post links them, not the order they were ticked.
    expect(mockApi.sendFurtherReading).toHaveBeenCalledWith(POST_ID, {
      destination,
      urls: [GAP, FOLDBENCH],
    });
    await waitFor(() => {
      expect(queryBar()).not.toBeInTheDocument();
    });
    expect(rowOf(GAP_TITLE)).toHaveTextContent(
      destination === 'reader' ? 'In Reader' : 'In Instapaper',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    // Focus follows the send to the first item still to tick.
    expect(tick(TRANSFER_TITLE)).toHaveFocus();
  });

  it('keeps what did not go ticked after a partial send, and says how much landed', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockResolvedValue(landed({ reader: [GAP] }, [FOLDBENCH]));
    renderSection();

    await user.click(tick(GAP_TITLE));
    await user.click(tick(FOLDBENCH_TITLE));
    await user.click(button('Send to Reader'));

    await screen.findByText("Sent 1 of 2 to Reader — Instapaper didn't answer for the other");
    expect(rowOf(GAP_TITLE)).toHaveTextContent('In Reader');
    expect(tick(FOLDBENCH_TITLE)).toHaveAttribute('aria-checked', 'true');
    expect(within(bar()).getByText('1 selected')).toBeInTheDocument();
  });

  it('keeps every tick when the send fails outright', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockRejectedValue(
      new api.ApiError('409', 409, 'There is no “To Reader” folder in Instapaper'),
    );
    renderSection();

    await user.click(tick(GAP_TITLE));
    await user.click(button('Send to Reader'));

    await screen.findByText('There is no “To Reader” folder in Instapaper');
    expect(tick(GAP_TITLE)).toHaveAttribute('aria-checked', 'true');
    expect(button('Send to Reader')).toBeEnabled();
  });

  it('still holds them when the overview is closed and reopened mid-send', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockReturnValue(new Promise(() => {}));
    const view = renderSection();

    await user.click(tick(GAP_TITLE));
    await user.click(button('Send to Reader'));
    view.rerender(<p>closed</p>);
    view.rerender(<LiveSection />);

    expect(button('Select all Further reading')).toBeDisabled();
    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
  });

  it('holds every control while a send is in the air', async () => {
    const user = userEvent.setup();
    const sending = deferred<FurtherReadingSendResult>();
    mockApi.sendFurtherReading.mockReturnValue(sending.promise);
    renderSection();

    await user.click(tick(GAP_TITLE));
    await user.click(button('Send to Instapaper'));

    expect(button('Sending…')).toBeDisabled();
    expect(button('Send to Reader')).toBeDisabled();
    expect(button('Clear')).toBeDisabled();
    expect(button('Select all Further reading')).toBeDisabled();
    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();

    sending.resolve(landed({ instapaper: [GAP] }));
    await waitFor(() => {
      expect(tick(TRANSFER_TITLE)).toBeEnabled();
    });
  });
});

describe('FurtherReading — a deployment with no Instapaper', () => {
  it('is a plain list of links, with no ticks and no sends', () => {
    renderSection({ reader: [GAP] }, false);

    expect(screen.getByRole('heading', { level: 3, name: 'Further reading' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: GAP_TITLE });
    expect(link).toHaveAttribute('href', GAP);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(rowOf(GAP_TITLE)).toHaveTextContent(`${GAP_TITLE} — ${PIECES[0]?.note ?? ''}`);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
