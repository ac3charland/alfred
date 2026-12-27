import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import {
  FURTHER_READING_FIXTURE,
  makeReaderPost,
  resetReaderFixtureClock,
} from '@/lib/reader/fixtures';
import { useReaderPosts } from '@/lib/stores/reader-store';
import type { ReaderFurtherReadingSent, ReaderPostListItem } from '@/lib/types';

import { FurtherReading } from './further-reading';
import { renderReader } from './test-helpers';

// A partial mock: the send is stubbed, but `ApiError` stays the real class.
jest.mock('@/lib/api-client', () => ({
  ...jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client'),
  sendFurtherReading: jest.fn(),
}));
const mockApi = jest.mocked(api);

const PUBLICATION_ID = '00000000-0000-4000-8000-000000000001';
const ITEMS = FURTHER_READING_FIXTURE;
const [PAPER, ESSAY, NOTES, REPLY] = ITEMS.map((item) => item.url) as [
  string,
  string,
  string,
  string,
];

function row(overrides: Parameters<typeof makeReaderPost>[1] = {}): ReaderPostListItem {
  const {
    text: _text,
    html: _html,
    ...item
  } = makeReaderPost(PUBLICATION_ID, { id: 'p-1', summary_state: 'done', ...overrides });
  return item;
}

/** The checklist, reading its sent marks off the store's row — so a send's answer shows up. */
function Connected({ configured = true }: { configured?: boolean }) {
  const post = useReaderPosts()[0] ?? row();
  return (
    <FurtherReading
      postId={post.id}
      items={ITEMS}
      sentReader={post.further_sent_reader}
      sentInstapaper={post.further_sent_instapaper}
      configured={configured}
    />
  );
}

function renderChecklist(initial: ReaderPostListItem = row(), configured = true) {
  return renderReader(<Connected configured={configured} />, [initial], undefined, {
    instapaperConfigured: configured,
  });
}

function box(title: string): HTMLElement {
  return screen.getByRole('checkbox', { name: new RegExp(title.slice(0, 20)) });
}

beforeEach(() => {
  resetReaderFixtureClock();
  jest.clearAllMocks();
});

describe('FurtherReading — the checklist', () => {
  it('draws each item as a checkbox row with its title and note, unticked, and no bar', () => {
    renderChecklist();

    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(4);
    expect(boxes[0]).toHaveAttribute('aria-checked', 'false');
    expect(boxes[0]).toHaveTextContent('The sim-to-real gap in dexterous manipulation');
    expect(boxes[0]).toHaveTextContent('per-task numbers for the folding benchmark');
    expect(screen.queryByRole('group', { name: 'Selected links' })).toBeNull();
  });

  it('gives each row a sibling open link to a new tab, never inside the checkbox', () => {
    renderChecklist();

    const link = screen.getByRole('link', {
      name: 'Open The sim-to-real gap in dexterous manipulation',
    });
    expect(link).toHaveAttribute('href', PAPER);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(box('The sim-to-real gap')).not.toContainElement(link);
    expect(link.closest('[role="checkbox"]')).toBeNull();
  });

  it('ticks on click and on Space, and does nothing on Enter', async () => {
    const user = userEvent.setup();
    renderChecklist();

    await user.click(box('The sim-to-real gap'));
    expect(box('The sim-to-real gap')).toHaveAttribute('aria-checked', 'true');

    box('Why most robotics').focus();
    await user.keyboard(' ');
    expect(box('Why most robotics')).toHaveAttribute('aria-checked', 'true');

    box('FoldBench').focus();
    await user.keyboard('{Enter}');
    expect(box('FoldBench')).toHaveAttribute('aria-checked', 'false');

    const bar = screen.getByRole('group', { name: 'Selected links' });
    expect(within(bar).getByText('2 selected')).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Send to Reader' })).toBeInTheDocument();
    expect(within(bar).getByRole('button', { name: 'Send to Instapaper' })).toBeInTheDocument();
  });

  it('Select all ticks only unsent items, then reads Deselect all', async () => {
    const user = userEvent.setup();
    renderChecklist(row({ further_sent_reader: [PAPER] }));

    await user.click(screen.getByRole('button', { name: 'Select all Further reading' }));

    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    for (const checkbox of screen.getAllByRole('checkbox')) {
      expect(checkbox).toHaveAttribute('aria-checked', 'true');
    }
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deselect all Further reading' }));
    expect(screen.getByRole('button', { name: 'Select all Further reading' })).toBeInTheDocument();
  });

  it('Clear unticks everything', async () => {
    const user = userEvent.setup();
    renderChecklist();

    await user.click(box('The sim-to-real gap'));
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(box('The sim-to-real gap')).toHaveAttribute('aria-checked', 'false');
  });
});

describe('FurtherReading — sent items', () => {
  it('marks items In Reader (green) or In Instapaper (muted), untickable, keeping the open link', () => {
    renderChecklist(row({ further_sent_reader: [PAPER], further_sent_instapaper: [NOTES] }));

    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    const statuses = screen.getAllByTestId('further-reading-status');
    expect(statuses.map((status) => status.textContent)).toEqual(['In Reader', 'In Instapaper']);
    expect(statuses[0]).toHaveClass('text-accent-green');
    expect(statuses[1]).toHaveClass('text-muted-foreground');
    expect(screen.getByRole('link', { name: 'Open FoldBench v2 release notes' })).toHaveAttribute(
      'href',
      NOTES,
    );
  });

  it('reads In Reader for a URL in both lists', () => {
    renderChecklist(row({ further_sent_reader: [ESSAY], further_sent_instapaper: [ESSAY] }));
    expect(screen.getAllByTestId('further-reading-status').map((s) => s.textContent)).toEqual([
      'In Reader',
    ]);
  });

  it('reads All sent once nothing is left to tick', () => {
    renderChecklist(
      row({ further_sent_reader: [PAPER, ESSAY], further_sent_instapaper: [NOTES, REPLY] }),
    );
    expect(screen.getByText('All sent')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Select all/ })).not.toBeInTheDocument();
  });
});

describe('FurtherReading — sending', () => {
  it('sends the ticked links to the Reader, then shows them marked and clears the ticks', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockResolvedValue({
      post: row({ further_sent_reader: [PAPER, NOTES] }),
      attempted: 2,
      unsent: [],
    });
    renderChecklist();

    await user.click(box('The sim-to-real gap'));
    await user.click(box('FoldBench'));
    await user.click(screen.getByRole('button', { name: 'Send to Reader' }));

    expect(mockApi.sendFurtherReading).toHaveBeenCalledWith('p-1', {
      destination: 'reader',
      urls: [PAPER, NOTES],
    });
    await waitFor(() => {
      expect(screen.getAllByTestId('further-reading-status')).toHaveLength(2);
    });
    for (const checkbox of screen.getAllByRole('checkbox')) {
      expect(checkbox).toHaveAttribute('aria-checked', 'false');
    }
  });

  it('sends to Instapaper with the other button', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockResolvedValue({
      post: row({ further_sent_instapaper: [ESSAY] }),
      attempted: 2,
      unsent: [],
    });
    renderChecklist();

    await user.click(box('Why most robotics'));
    await user.click(screen.getByRole('button', { name: 'Send to Instapaper' }));

    expect(mockApi.sendFurtherReading).toHaveBeenCalledWith('p-1', {
      destination: 'instapaper',
      urls: [ESSAY],
    });
    expect(await screen.findByText('In Instapaper')).toBeInTheDocument();
  });

  it('disables every control while a send is in flight, the pressed button reading Sending…', async () => {
    const user = userEvent.setup();
    let settle!: (value: ReaderFurtherReadingSent) => void;
    mockApi.sendFurtherReading.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    renderChecklist();

    await user.click(box('The sim-to-real gap'));
    await user.click(screen.getByRole('button', { name: 'Send to Reader' }));

    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send to Instapaper' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Select all/ })).toBeDisabled();
    for (const checkbox of screen.getAllByRole('checkbox')) expect(checkbox).toBeDisabled();

    settle({ post: row({ further_sent_reader: [PAPER] }), attempted: 1, unsent: [] });
    expect(await screen.findByText('In Reader')).toBeInTheDocument();
  });

  it('keeps what did not go ticked after a partial send, and toasts it', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockResolvedValue({
      post: row({ further_sent_reader: [PAPER] }),
      attempted: 2,
      unsent: [NOTES],
      reason: "Instapaper didn't answer",
    });
    renderChecklist();

    await user.click(box('The sim-to-real gap'));
    await user.click(box('FoldBench'));
    await user.click(screen.getByRole('button', { name: 'Send to Reader' }));

    expect(
      await screen.findByText("Sent 1 of 2 to Reader — Instapaper didn't answer for the other"),
    ).toBeInTheDocument();
    expect(box('FoldBench')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('keeps every tick after a failed send', async () => {
    const user = userEvent.setup();
    mockApi.sendFurtherReading.mockRejectedValue(
      new api.ApiError('failed', 409, 'There is no “To Reader” folder in Instapaper'),
    );
    renderChecklist();

    await user.click(box('The sim-to-real gap'));
    await user.click(screen.getByRole('button', { name: 'Send to Reader' }));

    expect(
      await screen.findByText('There is no “To Reader” folder in Instapaper'),
    ).toBeInTheDocument();
    expect(box('The sim-to-real gap')).toHaveAttribute('aria-checked', 'true');
  });
});

describe('FurtherReading — no Instapaper', () => {
  it('is a plain list of links with notes: no ticks, no bar', () => {
    renderChecklist(row(), false);

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Selected links' })).not.toBeInTheDocument();
    const link = screen.getByRole('link', {
      name: 'The sim-to-real gap in dexterous manipulation',
    });
    expect(link).toHaveAttribute('href', PAPER);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(
      '— The paper behind the lead item',
    );
  });

  it('draws nothing for an empty list', () => {
    renderReader(
      <FurtherReading postId="p-1" items={[]} sentReader={[]} sentInstapaper={[]} configured />,
    );
    expect(screen.queryByRole('heading', { name: 'Further reading' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('further-reading')).not.toBeInTheDocument();
  });
});
