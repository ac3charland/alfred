import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { MOBILE_QUERY } from '@/lib/hooks/use-media-query';
import { makeDocProject, makeDocStory, makeProjectDoc } from '@/lib/reader/doc-fixtures';
import type { CodeItem, CodeSessionLink, Item, ProjectDoc, ProjectDocListItem } from '@/lib/types';

import { DocsView } from './docs-view';
import { type RenderReaderOptions, renderReader } from './test-helpers';

// react-markdown is pure ESM, which Jest doesn't transform.
jest.mock('react-markdown', () => ({
  __esModule: true,
  default: ({ children }: { children?: string }) => <div data-testid="markdown">{children}</div>,
}));
jest.mock('remark-gfm', () => ({ __esModule: true, default: () => {} }));

jest.mock('@/lib/api-client', () => ({
  ...jest.createMockFromModule<typeof import('@/lib/api-client')>('@/lib/api-client'),
  ApiError: jest.requireActual<typeof import('@/lib/api-client')>('@/lib/api-client').ApiError,
}));
const mockApi = jest.mocked(api);

const NOW = new Date('2026-12-27T12:00:00.000Z');
const PR = 'https://github.com/ac3charland/alfred/pull/506';

const SPEC_STORY = makeDocStory({
  item_id: 'item-spec',
  ref: 'ALF-374',
  title: 'Make the epic picker mobile-friendly',
});
const SPIKE_STORY = makeDocStory({
  item_id: 'item-spike',
  ref: 'ALF-351',
  title: 'Spike: Consolidate the cron triggers',
  factory_state: 'done',
});
const SPEC_TITLE = 'Make the epic picker mobile-friendly';
const SPIKE_TITLE = 'Consolidate the cron triggers';

function listed(overrides: Partial<ProjectDoc>): ProjectDocListItem {
  const { body: _body, ...doc } = makeProjectDoc(overrides);
  return doc;
}

const spec = (overrides: Partial<ProjectDoc> = {}) =>
  listed({ id: 'spec', kind: 'spec', item_id: 'item-spec', gist: 'It fits.', ...overrides });
const review = (overrides: Partial<ProjectDoc> = {}) =>
  spec({ state: 'in_review', pr_url: PR, ...overrides });
const spike = (overrides: Partial<ProjectDoc> = {}) =>
  listed({
    id: 'spike',
    item_id: 'item-spike',
    path: 'docs/spikes/ALF-351.html',
    summary_state: 'done',
    gist: 'One trigger can replace all five.',
    ...overrides,
  });

const ACTIONS = [
  { title: 'Spike: probe a self call', notes: 'On a throwaway Worker.' },
  { title: 'Move the cron jobs', notes: 'Only if the probe passes.' },
];

function renderDocs(docs: ProjectDocListItem[], options: RenderReaderOptions = {}) {
  return renderReader(<DocsView now={NOW} />, [], undefined, {
    docs,
    stories: [SPEC_STORY, SPIKE_STORY],
    projects: [makeDocProject()],
    ...options,
  });
}

const row = (title: string) => screen.getByRole('group', { name: title });
const within_ = (title: string) => within(row(title));

/** jsdom runs no transitions, so the collapse's end is fired by hand. */
function finishCollapse() {
  const leaving = screen
    .getAllByTestId('doc-row-collapse')
    .find((node) => node.className.includes('grid-rows-[0fr]'));
  if (leaving === undefined) throw new Error('No row is leaving');
  const event = new Event('transitionend', { bubbles: true });
  Object.defineProperty(event, 'propertyName', { value: 'grid-template-rows' });
  fireEvent(leaving, event);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockApi.fetchReaderPosts.mockResolvedValue([]);
  mockApi.fetchReaderHealth.mockResolvedValue({ health: undefined, account: undefined });
  mockApi.fetchReaderDocBody.mockResolvedValue({ markdown: 'The text', path: 'x.md' });
  mockApi.patchReaderDoc.mockImplementation((id, body) =>
    Promise.resolve(
      listed({ id, read_at: 'read' in body && body.read ? NOW.toISOString() : null }),
    ),
  );
  jest.spyOn(globalThis, 'open').mockImplementation(() => null);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the list', () => {
  it('groups the unread documents under counted headings, and leaves an empty group out', () => {
    const { unmount } = renderDocs([
      spec(),
      spike(),
      spike({ id: 'b', item_id: null, title: 'B' }),
    ]);
    expect(screen.getByText('3 to read')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Specs · 1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Spikes · 2' })).toBeInTheDocument();
    unmount();

    renderDocs([spike()]);
    expect(screen.queryByRole('heading', { name: /Specs ·/ })).not.toBeInTheDocument();
  });

  it('says so when there is nothing in a tab', async () => {
    const user = userEvent.setup();
    renderDocs([]);
    expect(
      screen.getByText('Specs land here when their PR opens, spikes when theirs merges.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Read' }));
    expect(screen.getAllByText('Nothing read yet')).toHaveLength(2);
  });

  it('links the ref to its ticket on the board and the session to Claude, by lane', () => {
    const sessions: CodeSessionLink[] = [
      {
        session_id: 'session_new',
        ref: 'ALF-374',
        repo: 'ac3charland/alfred',
        launch_lane: 'refinement',
        session_created_at: '2026-12-22T00:00:00Z',
      },
    ];
    renderDocs([spec()], { sessions });
    expect(screen.getByRole('link', { name: 'ALF-374' })).toHaveAttribute(
      'href',
      '/code/project-1?story=ALF-374',
    );
    expect(screen.getByRole('link', { name: 'Refinement session' })).toHaveAttribute(
      'href',
      'https://claude.ai/code/session_new',
    );
  });

  it('leaves out what a ticketless document with no session or action items has not got', () => {
    renderDocs([listed({ id: 'loose', title: 'LLM wiki' })]);
    const loose = within_('LLM wiki');
    expect(loose.getByText('alfred')).toBeInTheDocument();
    expect(loose.queryByRole('link')).not.toBeInTheDocument();
    expect(loose.queryByRole('button', { name: /action items/i })).not.toBeInTheDocument();
  });

  it('badges a spec in review, a changed document and a built spec', async () => {
    const user = userEvent.setup();
    const built = { ...SPEC_STORY, item_id: 'item-built', title: 'Built', factory_state: 'done' };
    renderDocs(
      [
        review({ updated_since_seen: true }),
        spec({ id: 'built', item_id: 'item-built', read_at: null }),
      ],
      { stories: [SPEC_STORY, built as typeof SPEC_STORY] },
    );
    expect(within_(SPEC_TITLE).getByText('In review')).toBeInTheDocument();
    expect(within_(SPEC_TITLE).getByText('Updated')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Read', pressed: false }));
    expect(within_('Built').getByText('Done')).toBeInTheDocument();
    expect(within_('Built').queryByRole('button', { name: /Mark/ })).not.toBeInTheDocument();
  });

  it('retries a failed or refused summary, and offers that nowhere else', async () => {
    const user = userEvent.setup();
    renderDocs([
      spike({ summary_state: 'failed', gist: null, last_error: 'schema' }),
      listed({ id: 'waiting', title: 'Waiting', summary_state: 'pending' }),
    ]);
    expect(within_('Waiting').getByText('summarising…')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Retry summary' })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Retry summary' }));
    expect(mockApi.patchReaderDoc).toHaveBeenCalledWith('spike', { resummarize: true });
    expect(within_(SPIKE_TITLE).getByText('summarising…')).toBeInTheDocument();
  });
});

describe('a row on touch', () => {
  it('takes back the row inset, so row text lines up with the heading', () => {
    renderDocs([spec()]);
    expect(screen.getByTestId('doc-row-collapse').parentElement).toHaveClass('touch:-mx-3');
  });

  it('gives the ticket link a hit area clear of the title’s', () => {
    renderDocs([spec()]);
    const [link] = within_(SPEC_TITLE).getAllByRole('link');
    expect(link).toHaveClass('tap-target');
    expect(within_(SPEC_TITLE).getByRole('button', { name: SPEC_TITLE })).toHaveClass(
      'touch:mt-2',
      'touch:min-h-11',
    );
  });
});

describe('marking read', () => {
  it('collapses the row, then moves it to the Read tab, and back again', async () => {
    const user = userEvent.setup();
    renderDocs([spike()]);

    await user.click(screen.getByRole('button', { name: 'Mark read' }));
    expect(mockApi.patchReaderDoc).not.toHaveBeenCalled();
    finishCollapse();
    await waitFor(() => {
      expect(screen.getAllByText('Nothing to read')).toHaveLength(2);
    });

    await user.click(screen.getByRole('button', { name: 'Read' }));
    await user.click(screen.getByRole('button', { name: 'Mark unread' }));
    finishCollapse();
    expect(mockApi.patchReaderDoc).toHaveBeenLastCalledWith('spike', { read: false });
    await waitFor(() => {
      expect(screen.getAllByText('Nothing read yet')).toHaveLength(2);
    });
  });
});

describe('a spec’s own verb', () => {
  it('is Review PR while in review and Implement once merged, never both', () => {
    const { unmount } = renderDocs([review()]);
    expect(screen.getByRole('link', { name: 'Review PR' })).toHaveAttribute('href', PR);
    expect(screen.queryByRole('button', { name: 'Implement' })).not.toBeInTheDocument();
    unmount();

    renderDocs([spec({ pr_url: PR })]);
    expect(screen.getByRole('button', { name: 'Implement' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Review PR' })).not.toBeInTheDocument();
  });

  it('Implement launches the story, and the spec leaves Unread', async () => {
    mockApi.updateCodeState.mockResolvedValue({
      item_id: 'item-spec',
      factory_state: 'in_development',
    } as unknown as CodeItem);
    const user = userEvent.setup();
    renderDocs([spec()]);

    await user.click(screen.getByRole('button', { name: 'Implement' }));

    expect(mockApi.updateCodeState).toHaveBeenCalledWith(
      'ALF-374',
      'in_development',
      expect.anything(),
    );
    await waitFor(() => {
      expect(globalThis.open).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('group', { name: SPEC_TITLE })).not.toBeInTheDocument();
  });
});

const withActions = (overrides: Partial<ProjectDoc> = {}) =>
  spike({ action_items: ACTIONS, ...overrides });

async function openItems(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Action items · 2' }));
}

describe('action items', () => {
  it('sends the ticked ones, which then read Sent and can’t be ticked', async () => {
    mockApi.sendDocActionItems.mockResolvedValue({
      doc: withActions({ sent_action_items: [ACTIONS[0]?.title ?? ''] }),
      items: [],
    });
    const user = userEvent.setup();
    renderDocs([withActions()]);
    await openItems(user);

    await user.click(screen.getByRole('checkbox', { name: /probe a self call/ }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add 1 to Inbox' }));

    expect(mockApi.sendDocActionItems).toHaveBeenCalledWith('spike', {
      titles: ['Spike: probe a self call'],
    });
    expect(await screen.findByText('Sent')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /probe a self call/ })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Move the cron jobs/ })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Added to Inbox' })).toHaveAttribute(
      'href',
      '/?view=inbox',
    );
  });

  it('selects, deselects and clears, and keeps its ticks when a send fails', async () => {
    mockApi.sendDocActionItems.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderDocs([withActions()]);
    await openItems(user);

    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Deselect all' }));
    expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Add 2 to Inbox' }));
    expect(await screen.findByText("Couldn't add those to the Inbox")).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);
  });

  it('counts every item on the verb, sent or not, and says when all have gone', async () => {
    const user = userEvent.setup();
    renderDocs([withActions({ sent_action_items: ACTIONS.map(({ title }) => title) })]);
    await openItems(user);
    expect(screen.getByText('All sent')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide action items' })).toBeInTheDocument();
  });
});

describe('the viewer', () => {
  it.each(['Read', SPEC_TITLE])('opens from %s, and leaves the row unread', async (name) => {
    const user = userEvent.setup();
    renderDocs([spec({ updated_since_seen: true })]);

    await user.click(within_(SPEC_TITLE).getByRole('button', { name }));
    const dialog = await screen.findByRole('dialog', { name: SPEC_TITLE });
    expect(await within(dialog).findByText('The text')).toBeInTheDocument();
    expect(mockApi.patchReaderDoc).toHaveBeenCalledWith('spec', { seen: true });

    await user.click(within(dialog).getByRole('button', { name: 'Close document' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within_(SPEC_TITLE).queryByText('Updated')).not.toBeInTheDocument();
    expect(screen.getByText('1 to read')).toBeInTheDocument();
    expect(mockApi.patchReaderDoc).toHaveBeenCalledTimes(1);
  });

  it('wraps long tokens and scrolls tables inside the screen on touch', async () => {
    const user = userEvent.setup();
    renderDocs([spec()]);
    await user.click(within_(SPEC_TITLE).getByRole('button', { name: 'Read' }));

    const markdown = await screen.findByTestId('spec-markdown');
    expect(markdown.parentElement).toHaveClass(
      'touch:[overflow-wrap:anywhere]',
      'touch:[&_table]:block',
      'touch:[&_table]:overflow-x-auto',
      'touch:[&_table]:[overflow-wrap:normal]',
    );
  });

  it('marks read and closes', async () => {
    const user = userEvent.setup();
    renderDocs([spike()]);
    await user.click(within_(SPIKE_TITLE).getByRole('button', { name: 'Read' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Mark read' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockApi.patchReaderDoc).toHaveBeenLastCalledWith('spike', { read: true });
    expect(screen.getAllByText('Nothing to read')).toHaveLength(2);
  });

  it('has no Mark read on a document already read, and keeps Review PR open', async () => {
    const user = userEvent.setup();
    renderDocs([review({ read_at: NOW.toISOString() })]);
    await user.click(screen.getByRole('button', { name: 'Read' }));
    await user.click(within_(SPEC_TITLE).getByRole('button', { name: 'Read' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Mark read' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('link', { name: 'Review PR' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('has no Mark read on a spec its own implementation has read', async () => {
    const user = userEvent.setup();
    renderDocs([spec()], { stories: [{ ...SPEC_STORY, factory_state: 'in_development' }] });
    await user.click(screen.getByRole('button', { name: 'Read' }));
    await user.click(within_(SPEC_TITLE).getByRole('button', { name: 'Read' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Mark read' })).not.toBeInTheDocument();
  });

  it('keeps the text being read when a newer one won’t load', async () => {
    const user = userEvent.setup();
    renderDocs([review()]);
    await user.click(within_(SPEC_TITLE).getByRole('button', { name: 'Read' }));
    expect(await screen.findByText('The text')).toBeInTheDocument();

    mockApi.listCode.mockResolvedValue([]);
    mockApi.listCodeByIds.mockResolvedValue([]);
    mockApi.fetchReaderDocs.mockResolvedValue([review({ sha: 'sha-2' })]);
    mockApi.fetchReaderDocBody.mockRejectedValue(new Error('offline'));
    act(() => {
      globalThis.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => {
      expect(mockApi.fetchReaderDocBody).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('The text')).toBeInTheDocument();
    expect(screen.queryByText('Couldn’t load this document')).not.toBeInTheDocument();
  });

  it('renders an HTML document that opens with no doctype in its frame', async () => {
    // HTML makes `<!doctype>` and `<html>` optional, and Bookmark Express's documents omit both.
    const html = '<meta charset="utf-8">\n<title>BMX-3</title>\n<h1>Findings</h1>';
    mockApi.fetchReaderDocBody.mockResolvedValue({
      markdown: html,
      path: 'specs/BMX-3-feature-exploration.html',
    });
    const user = userEvent.setup();
    renderDocs([spike({ path: 'specs/BMX-3-feature-exploration.html' })]);
    await user.click(within_(SPIKE_TITLE).getByRole('button', { name: 'Read' }));

    expect(await screen.findByTestId('spec-html')).toHaveAttribute('srcdoc', html);
    expect(screen.queryByTestId('spec-markdown')).not.toBeInTheDocument();
  });

  it('goes by the name that came with the text when the row’s is behind', async () => {
    // Renamed from markdown after the list was read.
    const html = '<meta charset="utf-8">\n<h1>Findings</h1>';
    mockApi.fetchReaderDocBody.mockResolvedValue({
      markdown: html,
      path: 'docs/spikes/ALF-351.html',
    });
    const user = userEvent.setup();
    renderDocs([spike({ path: 'docs/spikes/ALF-351.md' })]);
    await user.click(within_(SPIKE_TITLE).getByRole('button', { name: 'Read' }));

    expect(await screen.findByTestId('spec-html')).toHaveAttribute('srcdoc', html);
  });

  it('closes on Implement and launches', async () => {
    mockApi.updateCodeState.mockResolvedValue({ item_id: 'item-spec' } as unknown as CodeItem);
    const user = userEvent.setup();
    renderDocs([spec()]);
    await user.click(within_(SPEC_TITLE).getByRole('button', { name: 'Read' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Implement' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockApi.updateCodeState).toHaveBeenCalledTimes(1);
  });

  it('says so when the text won’t load, tries again, and still marks read', async () => {
    mockApi.fetchReaderDocBody.mockRejectedValueOnce(new Error('404'));
    const user = userEvent.setup();
    renderDocs([spike()]);
    await user.click(within_(SPIKE_TITLE).getByRole('button', { name: 'Read' }));

    expect(await screen.findByText('Couldn’t load this document')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/ac3charland/alfred/blob/main/docs/spikes/ALF-351.html',
    );
    expect(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark read' }),
    ).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('The text')).toBeInTheDocument();
  });

  it('loads a changed document when the tab returns, and leaves an unchanged one alone', async () => {
    const user = userEvent.setup();
    renderDocs([review()]);
    await user.click(within_(SPEC_TITLE).getByRole('button', { name: 'Read' }));
    const before = await screen.findByTestId('spec-markdown');

    mockApi.fetchReaderDocs.mockResolvedValue([review()]);
    await act(async () => {
      globalThis.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    expect(mockApi.fetchReaderDocBody).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('spec-markdown')).toBe(before);

    mockApi.fetchReaderDocs.mockResolvedValue([review({ sha: 'sha-2', updated_since_seen: true })]);
    mockApi.fetchReaderDocBody.mockResolvedValue({ markdown: 'Revised', path: 'x.md' });
    act(() => {
      globalThis.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByText('Revised')).toBeInTheDocument();
    expect(screen.queryByText('Updated')).not.toBeInTheDocument();
  });

  it('puts its buttons in a bar at the bottom on a phone', async () => {
    jest.spyOn(globalThis, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query === MOBILE_QUERY,
          addEventListener: jest.fn(),
          removeEventListener: jest.fn(),
        }) as unknown as MediaQueryList,
    );
    const user = userEvent.setup();
    renderDocs([review()]);
    await user.click(within_(SPEC_TITLE).getByRole('button', { name: 'Read' }));
    const bar = within(await screen.findByTestId('full-screen-actions'));
    expect(bar.getByRole('button', { name: 'Mark read' })).toBeInTheDocument();
    expect(bar.getByRole('link', { name: 'Review PR' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Mark read' })).toHaveLength(1);
  });
});

describe('the keyboard', () => {
  it('walks both groups and runs the selected row’s verbs, with their keycaps', async () => {
    const user = userEvent.setup();
    renderDocs([spec(), spike({ action_items: ACTIONS })]);

    await user.keyboard('j');
    expect(row(SPEC_TITLE)).toHaveAttribute('data-selected', 'true');
    expect(
      within_(SPEC_TITLE)
        .getAllByText(/^[aeov]$/)
        .map((key) => key.textContent),
    ).toEqual(['o', 'e', 'a']);

    await user.keyboard('j');
    expect(row(SPIKE_TITLE)).toHaveAttribute('data-selected', 'true');
    await user.keyboard('v');
    expect(screen.getByRole('button', { name: 'Hide action items' })).toBeInTheDocument();

    await user.keyboard('a');
    expect(screen.getByRole('textbox', { name: 'New Inbox item' })).toHaveFocus();
    expect(screen.getByRole('textbox', { name: 'New Inbox item' })).toHaveValue('');
    await user.keyboard('{Escape}');

    await user.keyboard('o');
    const dialog = await screen.findByRole('dialog', { name: SPIKE_TITLE });
    // The viewer owns the keyboard while it is open: `e` must not archive the row behind it.
    await user.keyboard('e');
    expect(mockApi.patchReaderDoc).not.toHaveBeenCalledWith('spike', { read: true });
    await user.click(within(dialog).getByRole('button', { name: 'Close document' }));

    await user.keyboard('ke');
    finishCollapse();
    expect(mockApi.patchReaderDoc).toHaveBeenLastCalledWith('spec', { read: true });
    expect(row(SPIKE_TITLE)).toHaveAttribute('data-selected', 'true');
  });
});

describe('Add to Inbox', () => {
  it('notes the document’s title, ref and link', async () => {
    mockApi.createItem.mockResolvedValue({ id: 'made' } as unknown as Item);
    const user = userEvent.setup();
    renderDocs([review()]);
    await user.click(screen.getByRole('button', { name: 'Add to Inbox' }));
    await user.keyboard('Ask about tablets{Enter}');
    expect(mockApi.createItem).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Ask about tablets',
        source_url: PR,
        notes: `From the Reader: “${SPEC_TITLE}” — ALF-374\n${PR}`,
      }),
    );
  });
});
