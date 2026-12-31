import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as apiClient from '@/lib/api-client';
import { makeResearchPost } from '@/lib/reader/fixtures';
import { DEPARTURE_MS } from '@/lib/stores/departing-items-store';
import { renderWithProviders } from '@/lib/test-utils';
import type { CodeItem, Epic, Folder, Item, Project } from '@/lib/types';

import { InboxBulkBar, InboxSelectToggle } from './inbox-bulk-bar';
import { TaskList } from './task-list';

jest.mock('@/lib/api-client');
const mockUpdateItem = jest.mocked(apiClient.updateItem);
const mockEnterCodeModule = jest.mocked(apiClient.enterCodeModule);
const mockSendItemsToWiki = jest.mocked(apiClient.sendItemsToWiki);
const mockSendItemsToResearch = jest.mocked(apiClient.sendItemsToResearch);
const mockSendArticles = jest.mocked(apiClient.sendArticles);

const BASE: Item = {
  id: 'item-1',
  title: 'Task',
  notes: null,
  source_url: null,
  item_type: 'unclassified',
  created_at: '2025-01-01T10:00:00Z',
  raw_capture: null,
  due_date: null,
  due_time: null,
  status: 'active',
  completed_at: null,
  folder_id: null,
  dispatched_at: null,
  parent_id: null,
  occurrence_index: null,
  recurrence: null,
  priority: null,
  recurrence_series_id: null,
  intended_project_id: null,
  intended_epic_id: null,
  sort_order: 0,
  classified_at: null,
  classified_provider: null,
  classified_model: null,
  classified_prompt_version: null,
  classified_guess: null,
  classify_attempts: 0,
  weekly_plan_id: null,
  created_by_agent: false,
  source_session_id: null,
};

function makeItem(id: string, overrides: Partial<Item> = {}): Item {
  return { ...BASE, id, title: id, ...overrides };
}

const FOLDERS: Folder[] = [
  { description: null, id: 'f1', name: 'Work', created_at: '2025-01-01T00:00:00Z', sort_order: 1 },
];

const PROJECT: Project = {
  color: null,
  description: null,
  cloud_environment: null,
  exclude_from_pr_ratio: false,
  id: 'p1',
  name: 'Alfred',
  key: 'ALF',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  github_url: null,
  ref_seq: 0,
  created_at: '2025-01-01T00:00:00Z',
};

const EPIC: Epic = {
  id: 'e1',
  project_id: 'p1',
  name: 'Firewall',
  notes: null,
  ref_number: 1,
  ref: 'ALF-1',
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  created_at: '2025-01-01T00:00:00Z',
};

/** The sidecar row the gate's API call resolves with, one per admitted item. */
function makeSidecar(itemId: string, refNumber: number): CodeItem {
  return {
    item_id: itemId,
    project_id: 'p1',
    epic_id: 'e1',
    ref_number: refNumber,
    ref: `ALF-${String(refNumber)}`,
    factory_state: 'needs_refinement',
    lane: 'human',
    requires_refinement: true,
    done_at: null,
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    created_at: '2025-01-02T00:00:00Z',
    updated_at: '2025-01-02T00:00:00Z',
    priority: 1,
    priority_rev: 0,
  };
}

/** The Inbox in select mode: the header toggle, the selectable list, and the bulk bar. */
function InboxHarness() {
  return (
    <>
      <InboxSelectToggle />
      <TaskList scope={{ type: 'inbox' }} selectable />
      <InboxBulkBar />
    </>
  );
}

function renderInbox(
  tasks: Item[],
  folders: Folder[] = FOLDERS,
  code: { projects?: Project[]; epics?: Epic[] } = {},
  wikiWritable = false,
  researchConfigured = false,
  instapaperConfigured = false,
) {
  return renderWithProviders(<InboxHarness />, {
    tasks,
    folders,
    projects: code.projects ?? [],
    epics: code.epics ?? [],
    wiki: { writable: wikiWritable },
    researchConfigured,
    instapaperConfigured,
  });
}

/** Open a bar dropdown by clicking its trigger, then activate `item` via keyboard (Radix
 * blocks pointer clicks on portalled items in jsdom — see task-row.test). */
async function pickFromMenu(
  user: ReturnType<typeof userEvent.setup>,
  trigger: RegExp,
  item: RegExp,
): Promise<void> {
  await user.click(screen.getByRole('button', { name: trigger }));
  const target = await screen.findByRole('menuitem', { name: item });
  const count = screen.getAllByRole('menuitem').length;
  for (let index = 0; index < count; index += 1) {
    if (document.activeElement === target) break;
    await user.keyboard('[ArrowDown]');
  }
  await user.keyboard('[Enter]');
}

describe('Inbox select mode', () => {
  it('enters select mode: rows become selection checkboxes, no bar until one is picked', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1', { title: 'Email the accountant' })]);

    // Idle: a normal row, no selection control.
    expect(screen.queryByRole('button', { name: /select "email the accountant"/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Select' }));

    expect(
      screen.getByRole('button', { name: /select "email the accountant"/i }),
    ).toBeInTheDocument();
    // No items selected yet → no action bar.
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull();
  });

  it('toggling rows updates the live count and shows the bar', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1'), makeItem('u2')]);

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: /select "u1"/i }));
    await user.click(screen.getByRole('button', { name: /select "u2"/i }));

    const bar = screen.getByRole('region', { name: 'Bulk actions' });
    expect(bar).toHaveTextContent('2 selected');

    // Deselecting one drops the count.
    await user.click(screen.getByRole('button', { name: /deselect "u1"/i }));
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('1 selected');
  });

  it('gates Classify by shape (childless roots) and Move by type (task/unclassified)', async () => {
    // ALF-253 re-derived the gates: correcting a type is the common case now, so Classify is
    // enabled on any selection of childless roots whatever their current types; Move widens to
    // unclassified rows (filing classifies them) but still refuses a code row.
    const user = userEvent.setup();
    renderInbox([
      makeItem('u1', { item_type: 'unclassified' }),
      makeItem('t1', { item_type: 'task' }),
      makeItem('c1', { item_type: 'code' }),
      makeItem('parent', { item_type: 'task' }),
      makeItem('child', { item_type: 'task', parent_id: 'parent' }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Select' }));

    // A mixed unclassified + task selection: both actions live (all childless roots, all fileable).
    await user.click(screen.getByRole('button', { name: /select "u1"/i }));
    await user.click(screen.getByRole('button', { name: /select "t1"/i }));
    expect(screen.getByRole('button', { name: /classify as/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /move to folder/i })).toBeEnabled();

    // Adding a code row: Classify stays live (a childless root carries a type to correct);
    // Move disables — folders hold tasks.
    await user.click(screen.getByRole('button', { name: /select "c1"/i }));
    expect(screen.getByRole('button', { name: /classify as/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /move to folder/i })).toBeDisabled();

    // Swapping in a decomposed task: Classify disables (the shape gate — a parent's flip is
    // the one the database can't catch); Move re-enables.
    await user.click(screen.getByRole('button', { name: /deselect "c1"/i }));
    await user.click(screen.getByRole('button', { name: /select "parent"/i }));
    expect(screen.getByRole('button', { name: /classify as/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /move to folder/i })).toBeEnabled();
  });

  it('disables Send to Code with a hint when any selected row has children (ALF-129)', async () => {
    const user = userEvent.setup();
    renderInbox([
      makeItem('flat', { item_type: 'code' }),
      makeItem('parent', { item_type: 'code' }),
      makeItem('child', { item_type: 'code', parent_id: 'parent' }),
    ]);

    await user.click(screen.getByRole('button', { name: 'Select' }));

    // A childless selection sends as usual.
    await user.click(screen.getByRole('button', { name: /select "flat"/i }));
    expect(screen.getByRole('button', { name: /send to code/i })).toBeEnabled();

    // Adding the epic-shaped parent disables the bulk send (its own row menu converts it).
    await user.click(screen.getByRole('button', { name: /select "parent"/i }));
    const send = screen.getByRole('button', { name: /send to code/i });
    expect(send).toBeDisabled();
    expect(send).toHaveAttribute('title', expect.stringMatching(/row menu/i));
  });

  it('Esc exits select mode and clears the selection', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1')]);

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: /select "u1"/i }));
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument();
  });

  it('Classify → Task patches every selected item and exits on full success', async () => {
    mockUpdateItem.mockImplementation((id) => Promise.resolve(makeItem(id, { item_type: 'task' })));
    const user = userEvent.setup();
    renderInbox([makeItem('u1'), makeItem('u2')]);

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: /select "u1"/i }));
    await user.click(screen.getByRole('button', { name: /select "u2"/i }));

    await pickFromMenu(user, /classify as/i, /^task$/i);

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('u1', { item_type: 'task' });
    });
    expect(mockUpdateItem).toHaveBeenCalledWith('u2', { item_type: 'task' });
    // Full success → back to idle.
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Select' })).toBeInTheDocument();
  });

  it('Move → folder files every selected task into the chosen folder', async () => {
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(makeItem(id, { item_type: 'task', folder_id: 'f1' })),
    );
    const user = userEvent.setup();
    renderInbox([makeItem('t1', { item_type: 'task' }), makeItem('t2', { item_type: 'task' })]);

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: /select "t1"/i }));
    await user.click(screen.getByRole('button', { name: /select "t2"/i }));

    await pickFromMenu(user, /move to folder/i, /^work$/i);

    await waitFor(() => {
      // Filing IS the dispatch: location and residency move together, in one write per row.
      expect(mockUpdateItem).toHaveBeenCalledWith('t1', { folder_id: 'f1', dispatched: true });
    });
    expect(mockUpdateItem).toHaveBeenCalledWith('t2', { folder_id: 'f1', dispatched: true });
  });

  it('a partial failure keeps only the failed item selected for retry', async () => {
    // u1 saves, u2 fails.
    mockUpdateItem.mockImplementation((id) =>
      id === 'u2'
        ? Promise.reject(new Error('network'))
        : Promise.resolve(makeItem(id, { item_type: 'task' })),
    );
    const user = userEvent.setup();
    renderInbox([makeItem('u1'), makeItem('u2')]);

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: /select "u1"/i }));
    await user.click(screen.getByRole('button', { name: /select "u2"/i }));

    await pickFromMenu(user, /classify as/i, /^task$/i);

    // Still in select mode with just the failed item selected.
    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('1 selected');
    });
    expect(screen.getByRole('button', { name: /deselect "u2"/i })).toBeInTheDocument();
  });

  it('Send to Code → the confirmation toast deep-links to the board it sent them to', async () => {
    mockEnterCodeModule.mockImplementation((itemId) =>
      Promise.resolve(makeSidecar(itemId, itemId === 'c1' ? 42 : 43)),
    );
    const user = userEvent.setup();
    renderInbox(
      [makeItem('c1', { item_type: 'code' }), makeItem('c2', { item_type: 'code' })],
      [],
      {
        projects: [PROJECT],
        epics: [EPIC],
      },
    );

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: /select "c1"/i }));
    await user.click(screen.getByRole('button', { name: /select "c2"/i }));
    await user.click(screen.getByRole('button', { name: /send to code/i }));

    const gate = await screen.findByRole('dialog', { name: /send to code module/i });
    await user.click(await within(gate).findByRole('option', { name: /alfred/i }));
    await user.click(await within(gate).findByRole('option', { name: /firewall/i }));
    await user.click(within(gate).getByRole('button', { name: /send to code module/i }));

    // A batch has no single story to open, so the toast lands on the project's board — where
    // all of them just arrived — rather than staying inert text.
    expect(await screen.findByRole('link', { name: 'Sent 2 items to Code' })).toHaveAttribute(
      'href',
      '/code/p1',
    );
  });
});

// ---------------------------------------------------------------------------
// ALF-170 — Dispatch, the readiness line, and the select-mode metadata cluster
// ---------------------------------------------------------------------------

/**
 * Force a `prefers-reduced-motion` result for the duration of a test. `restoreMocks`
 * (jest.config) reverts the spy to the jest.setup stub after each test.
 */
function mockReducedMotion(matches: boolean): void {
  const mql = {
    matches,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn(),
  } as unknown as MediaQueryList;
  jest.spyOn(globalThis, 'matchMedia').mockReturnValue(mql);
}

/** The grid-rows collapse wrapper for `title`'s row, and the clipped child it drives. */
function exitLayersFor(title: string): { collapse: HTMLElement; content: HTMLElement } {
  const li = screen.getByText(title).closest('li');
  if (!li) throw new Error(`no row found for "${title}"`);
  const collapse = li.querySelector<HTMLElement>('[data-testid="task-collapse"]');
  const content = collapse?.firstElementChild;
  if (!collapse || !(content instanceof HTMLElement)) throw new Error('no collapse wrapper');
  return { collapse, content };
}

/** Enter select mode and select each of `titles`. */
async function selectRows(
  user: ReturnType<typeof userEvent.setup>,
  titles: string[],
): Promise<void> {
  await user.click(screen.getByRole('button', { name: 'Select' }));
  for (const title of titles) {
    await user.click(screen.getByRole('button', { name: new RegExp(`select "${title}"`, 'i') }));
  }
}

describe('Dispatch (ALF-170)', () => {
  it('leads the bar, disabled with a hint while nothing selected is ready', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1', { item_type: 'unclassified' })]);

    await selectRows(user, ['u1']);

    const bar = screen.getByRole('region', { name: /bulk actions/i });
    const [first] = within(bar).getAllByRole('button');
    expect(first).toHaveAccessibleName('Dispatch');
    expect(first).toBeDisabled();
    expect(first).toHaveAttribute('title', 'Nothing in the selection is ready to dispatch');
  });

  it('reflects a folder set from the row ⋯ menu the next time select mode is entered', async () => {
    // The two surfaces are never on screen together (the row renders no ⋯ menu in select mode,
    // and the bar renders null outside it), so the label has to travel through the store.
    mockUpdateItem.mockResolvedValue(makeItem('u1', { item_type: 'task', folder_id: 'f1' }));
    const user = userEvent.setup();
    renderInbox([makeItem('u1', { item_type: 'task' })]);

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: /select "u1"/i }));
    expect(screen.getByRole('status')).toHaveTextContent('1 not ready — 1 needs a folder');

    // Leave select mode, label the row from its ⋯ menu, come back. (Both the header toggle and
    // the bar say "Done"; the header's is the one that carries `aria-pressed`.)
    await user.click(screen.getByRole('button', { name: 'Done', pressed: true }));
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await screen.findByRole('menu');
    await user.hover(screen.getByRole('menuitem', { name: 'Folder…' }));
    await user.keyboard('[ArrowRight]');
    await screen.findByRole('menuitem', { name: 'No folder' });
    await user.keyboard('[ArrowDown][Enter]');
    await screen.findByLabelText('Folder: Work');
    // The menu's teardown releases the `pointer-events: none` Radix puts on the body; clicking
    // the header toggle before that lands on nothing.
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: /select "u1"/i }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dispatch' })).toBeEnabled();
  });

  it('names what the selection is missing, grouped by reason, updating live', async () => {
    const user = userEvent.setup();
    renderInbox([
      makeItem('bare task', { item_type: 'task' }),
      makeItem('bare code', { item_type: 'code' }),
      makeItem('ready task', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
    ]);

    await selectRows(user, ['bare task', 'bare code']);
    expect(screen.getByRole('status')).toHaveTextContent(
      '2 not ready — 1 needs a folder, 1 needs a project',
    );

    // Selecting a ready row leaves the line about the other two…
    await user.click(screen.getByRole('button', { name: /select "ready task"/i }));
    expect(screen.getByRole('status')).toHaveTextContent(
      '2 not ready — 1 needs a folder, 1 needs a project',
    );

    // …and dropping the unready rows clears it entirely.
    await user.click(screen.getByRole('button', { name: /deselect "bare task"/i }));
    await user.click(screen.getByRole('button', { name: /deselect "bare code"/i }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('points an epic-shaped code row at its own row menu (ALF-185)', async () => {
    // The bulk bar has no epic path; the row's Dispatch runs the conversion, and the line
    // names that entry by the word it now wears.
    const user = userEvent.setup();
    renderInbox([
      makeItem('parent', { item_type: 'code', intended_project_id: 'p1', intended_epic_id: 'e1' }),
      makeItem('story', { item_type: 'code', parent_id: 'parent' }),
    ]);

    await selectRows(user, ['parent']);

    expect(screen.getByRole('status')).toHaveTextContent(
      '1 not ready — 1 dispatch from its own row menu',
    );
  });

  it('sends a mixed selection: task subtree PATCHed, code item gated, unready row left selected', async () => {
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(
        makeItem(id, { item_type: 'task', folder_id: 'f1', dispatched_at: '2025-01-02T00:00:00Z' }),
      ),
    );
    mockEnterCodeModule.mockResolvedValue(makeSidecar('ready code', 42));
    const user = userEvent.setup();
    renderInbox(
      [
        makeItem('ready task', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
        makeItem('subtask', {
          item_type: 'task',
          parent_id: 'ready task',
          folder_id: 'f1',
          dispatched_at: null,
        }),
        makeItem('ready code', {
          item_type: 'code',
          intended_project_id: 'p1',
          intended_epic_id: 'e1',
        }),
        makeItem('not ready', { item_type: 'task' }),
      ],
      FOLDERS,
      { projects: [PROJECT], epics: [EPIC] },
    );

    await selectRows(user, ['ready task', 'ready code', 'not ready']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    // The ready task and its whole subtree got the residency PATCH…
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('ready task', { dispatched: true });
    });
    expect(mockUpdateItem).toHaveBeenCalledWith('subtask', { dispatched: true });
    // …the ready code item went through the gate RPC with its own hints, no dialog…
    expect(mockEnterCodeModule).toHaveBeenCalledWith('ready code', 'p1', 'e1', true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // …the toast counts what went, with no deep link (a mixed dispatch has no one destination)…
    const toast = await screen.findByText('Dispatched 2 items');
    expect(toast.closest('a')).toBeNull();
    // …and the unready row stays selected with the readiness line still naming its blocker.
    expect(screen.getByRole('button', { name: /deselect "not ready"/i })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 not ready — 1 needs a folder');
    // The dispatched rows have left the Inbox view.
    expect(screen.queryByText('ready task')).not.toBeInTheDocument();
    expect(screen.queryByText('ready code')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// ALF-182 — every dispatched row leaves TOGETHER, on the capture box's own
// send-off slide, and the rows that stay pull up into the gap. The mutation is
// what unmounts them, so it waits until the exit has played (animate-then-commit,
// hoisted to the bar because the whole selection leaves at once).
// ---------------------------------------------------------------------------

describe('Dispatch sends every ready row off at once (ALF-182)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** The server's answer to a dispatch: the row comes back stamped with its residency. */
  function mockDispatchSucceeds(): void {
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(
        makeItem(id, { item_type: 'task', folder_id: 'f1', dispatched_at: '2025-01-02T00:00:00Z' }),
      ),
    );
  }

  const READY_ROWS = [
    makeItem('first', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
    makeItem('second', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
    makeItem('third', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
  ];

  it('slides every dispatched row out at once while the mutation waits', async () => {
    mockDispatchSucceeds();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderInbox([...READY_ROWS, makeItem('stays', { item_type: 'task', folder_id: 'f1' })]);

    await selectRows(user, ['first', 'second', 'third']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    // Every selected row — not just the first — is still mounted and playing the SAME exit:
    // the capture box's send-off slide over a height collapse that pulls the rest up.
    for (const title of ['first', 'second', 'third']) {
      const { collapse, content } = exitLayersFor(title);
      expect(collapse).toHaveClass('grid-rows-[0fr]');
      expect(content).toHaveClass('animate-send-off');
    }
    // The mutation that actually removes them has NOT fired yet — that's what would have
    // unmounted them mid-slide.
    expect(mockUpdateItem).not.toHaveBeenCalled();
  });

  it('leaves the rows that stay untouched', async () => {
    mockDispatchSucceeds();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderInbox([...READY_ROWS, makeItem('stays', { item_type: 'task', folder_id: 'f1' })]);

    await selectRows(user, ['first', 'second', 'third']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    const { collapse, content } = exitLayersFor('stays');
    expect(collapse).toHaveClass('grid-rows-[1fr]');
    expect(content).not.toHaveClass('animate-send-off');
  });

  it('commits the dispatch once the exit has run, and the rows are gone', async () => {
    mockDispatchSucceeds();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderInbox(READY_ROWS);

    await selectRows(user, ['first', 'second', 'third']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    await act(async () => {
      jest.advanceTimersByTime(DEPARTURE_MS);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('first', { dispatched: true });
    });
    expect(mockUpdateItem).toHaveBeenCalledWith('second', { dispatched: true });
    expect(mockUpdateItem).toHaveBeenCalledWith('third', { dispatched: true });
    await waitFor(() => {
      expect(screen.queryByText('first')).not.toBeInTheDocument();
    });
  });

  it('never sends an unready row off — it stays put while the ready ones leave', async () => {
    mockDispatchSucceeds();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderInbox([
      makeItem('ready', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
      makeItem('not ready', { item_type: 'task' }),
    ]);

    await selectRows(user, ['ready', 'not ready']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(exitLayersFor('ready').content).toHaveClass('animate-send-off');
    expect(exitLayersFor('not ready').content).not.toHaveClass('animate-send-off');
  });

  it('drops the exit flag when a failed dispatch puts the row back', async () => {
    mockUpdateItem.mockRejectedValue(new Error('network'));
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderInbox([makeItem('first', { item_type: 'task', folder_id: 'f1', dispatched_at: null })]);

    await selectRows(user, ['first']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));
    await act(async () => {
      jest.advanceTimersByTime(DEPARTURE_MS);
      await Promise.resolve();
    });

    // The rollback restores the row; it must render at rest, not stuck collapsed and invisible.
    await waitFor(() => {
      expect(exitLayersFor('first').collapse).toHaveClass('grid-rows-[1fr]');
    });
    expect(exitLayersFor('first').content).not.toHaveClass('animate-send-off');
  });

  it('keeps the exit playing when select mode is left mid-flight', async () => {
    mockDispatchSucceeds();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderInbox(READY_ROWS);

    await selectRows(user, ['first', 'second', 'third']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));
    // "Done" swaps every row back to its ordinary shape while the send-off is still running —
    // it must carry on from where it is, not snap back to full height and then blink out.
    const bar = screen.getByRole('region', { name: /bulk actions/i });
    await user.click(within(bar).getByRole('button', { name: 'Done' }));

    const { collapse, content } = exitLayersFor('first');
    expect(collapse).toHaveClass('grid-rows-[0fr]');
    expect(content).toHaveClass('animate-send-off');
  });

  it('under reduced motion the rows just go, with no exit to wait on', async () => {
    mockReducedMotion(true);
    mockDispatchSucceeds();
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderInbox(READY_ROWS);

    await selectRows(user, ['first', 'second', 'third']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    // No timer advanced: the mutation fired straight away.
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('first', { dispatched: true });
    });
  });
});

// ---------------------------------------------------------------------------
// ALF-200 — Dispatch is the action you press again and again: a clean sweep
// empties the selection but LEAVES select mode on, ready for the next batch.
// ---------------------------------------------------------------------------

describe('Dispatch keeps select mode open (ALF-200)', () => {
  it('a full success clears the selection and stays in select mode', async () => {
    // Reduced motion so the send-off resolves at once — the exit is ALF-182's business, not
    // this test's.
    mockReducedMotion(true);
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(
        makeItem(id, { item_type: 'task', folder_id: 'f1', dispatched_at: '2025-01-02T00:00:00Z' }),
      ),
    );
    const user = userEvent.setup();
    renderInbox([
      makeItem('sent one', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
      makeItem('sent two', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
      makeItem('left behind', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
    ]);

    await selectRows(user, ['sent one', 'sent two']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    // Both rows went, and the bar folds away with nothing left selected…
    await waitFor(() => {
      expect(screen.queryByText('sent one')).not.toBeInTheDocument();
    });
    expect(screen.queryByText('sent two')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).toBeNull();

    // …but select mode is still ON: the header still offers Done, and the row left behind is
    // still a selection control — so the next batch starts with a click, not a re-entry.
    expect(screen.getByRole('button', { name: 'Done' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /select "left behind"/i }));
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('1 selected');
  });

  it('a dispatch that sends nothing at all leaves the selection untouched', async () => {
    // Every ready row failing is not a reason to drop the batch: the same rows stay selected
    // and the same press retries them.
    mockReducedMotion(true);
    mockUpdateItem.mockRejectedValue(new Error('network'));
    const user = userEvent.setup();
    renderInbox([
      makeItem('doomed', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
      makeItem('unready', { item_type: 'task' }),
    ]);

    await selectRows(user, ['doomed', 'unready']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('doomed', { dispatched: true });
    });
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('2 selected');
  });
});

describe('select mode keeps the label chips, inert (S13)', () => {
  it('renders the metadata cluster inside the row button with no nested interactive element', async () => {
    const user = userEvent.setup();
    renderInbox(
      [
        makeItem('labelled', {
          item_type: 'task',
          folder_id: 'f1',
          dispatched_at: null,
          due_date: '2099-12-31',
          priority: 'high',
        }),
      ],
      FOLDERS,
    );

    await user.click(screen.getByRole('button', { name: 'Select' }));

    const row = screen.getByRole('button', { name: /select "labelled"/i });
    // The labels the dispatch decision rests on are visible…
    expect(within(row).getByRole('img', { name: 'Task' })).toBeInTheDocument();
    expect(within(row).getByText('Work')).toBeInTheDocument();
    expect(within(row).getByText(/dec 31/i)).toBeInTheDocument();
    // …and none of them is a control: a button inside a button is invalid HTML, and a click
    // here has exactly one meaning. Assert the absence, or the nested-button bug returns the
    // first time someone reuses the ordinary row's chip component in this branch.
    expect(within(row).queryAllByRole('button')).toHaveLength(0);
  });

  it('a click anywhere on the row — a chip included — only toggles selection', async () => {
    const user = userEvent.setup();
    renderInbox(
      [makeItem('labelled', { item_type: 'task', folder_id: 'f1', dispatched_at: null })],
      FOLDERS,
    );

    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByText('Work'));

    expect(screen.getByRole('button', { name: /deselect "labelled"/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // No picker opened — the chip is inert here.
    expect(screen.queryByRole('button', { name: 'No folder' })).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Knowledge rows — Classify as Knowledge, and Dispatch sends every idea in one request
// ---------------------------------------------------------------------------

/** A knowledge row — an idea bound for the wiki. */
function idea(id: string): Item {
  return makeItem(id, { item_type: 'knowledge' });
}

/** Open the bar's Classify as dropdown and list its entries. */
async function classifyEntries(user: ReturnType<typeof userEvent.setup>): Promise<string[]> {
  await user.click(screen.getByRole('button', { name: /classify as/i }));
  await screen.findByRole('menuitem', { name: 'Task' });
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
}

describe('knowledge in the bulk bar', () => {
  const WRITABLE = true;

  it('offers Knowledge after Code in Classify as when the wiki is writable', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1')], FOLDERS, {}, WRITABLE);

    await selectRows(user, ['u1']);

    expect(await classifyEntries(user)).toEqual(['Task', 'Code', 'Knowledge']);
  });

  it('offers no Knowledge when the wiki is not writable', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1')]);

    await selectRows(user, ['u1']);

    expect(await classifyEntries(user)).toEqual(['Task', 'Code']);
  });

  it('Classify → Knowledge sends every row the knowledge clear-set', async () => {
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(makeItem(id, { item_type: 'knowledge' })),
    );
    const user = userEvent.setup();
    renderInbox(
      [makeItem('u1'), makeItem('t1', { item_type: 'task', due_date: '2026-08-14' })],
      FOLDERS,
      {},
      WRITABLE,
    );

    await selectRows(user, ['u1', 't1']);
    await pickFromMenu(user, /classify as/i, /^knowledge$/i);

    const clears = {
      item_type: 'knowledge',
      due_date: null,
      due_time: null,
      recurrence: null,
      intended_project_id: null,
      intended_epic_id: null,
      folder_id: null,
    };
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('u1', clears);
    });
    expect(mockUpdateItem).toHaveBeenCalledWith('t1', clears);
  });

  it('names a knowledge row with a subtask: "1 not ready — 1 has subtasks"', async () => {
    const user = userEvent.setup();
    renderInbox(
      [idea('idea'), makeItem('child', { item_type: 'task', parent_id: 'idea' })],
      FOLDERS,
      {},
      WRITABLE,
    );

    await selectRows(user, ['idea']);

    expect(screen.getByRole('status')).toHaveTextContent('1 not ready — 1 has subtasks');
  });

  it('names ideas on an instance with no wiki writer: "3 not ready — 3 wiki not connected"', async () => {
    const user = userEvent.setup();
    renderInbox([idea('i1'), idea('i2'), idea('i3')]);

    await selectRows(user, ['i1', 'i2', 'i3']);

    expect(screen.getByRole('status')).toHaveTextContent('3 not ready — 3 wiki not connected');
    expect(screen.getByRole('button', { name: 'Dispatch' })).toBeDisabled();
  });

  it('dispatches every idea in ONE request and toasts "Sent 3 ideas to the wiki"', async () => {
    mockReducedMotion(true);
    mockSendItemsToWiki.mockResolvedValue({ sent: ['i1', 'i2', 'i3'] });
    const user = userEvent.setup();
    renderInbox([idea('i1'), idea('i2'), idea('i3')], FOLDERS, {}, WRITABLE);

    await selectRows(user, ['i1', 'i2', 'i3']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(await screen.findByText('Sent 3 ideas to the wiki')).toBeInTheDocument();
    expect(mockSendItemsToWiki).toHaveBeenCalledTimes(1);
    expect(mockSendItemsToWiki).toHaveBeenCalledWith({ ids: ['i1', 'i2', 'i3'] });
    for (const id of ['i1', 'i2', 'i3']) expect(screen.queryByText(id)).not.toBeInTheDocument();
  });

  it('says "Sent 1 idea to the wiki" for one', async () => {
    mockReducedMotion(true);
    mockSendItemsToWiki.mockResolvedValue({ sent: ['i1'] });
    const user = userEvent.setup();
    renderInbox([idea('i1'), idea('i2')], FOLDERS, {}, WRITABLE);

    await selectRows(user, ['i1']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(await screen.findByText('Sent 1 idea to the wiki')).toBeInTheDocument();
  });

  it('keeps the "Dispatched n items" toast when anything else went too', async () => {
    mockReducedMotion(true);
    mockSendItemsToWiki.mockResolvedValue({ sent: ['i1'] });
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(
        makeItem(id, { item_type: 'task', folder_id: 'f1', dispatched_at: '2025-01-02T00:00:00Z' }),
      ),
    );
    const user = userEvent.setup();
    renderInbox(
      [idea('i1'), makeItem('t1', { item_type: 'task', folder_id: 'f1', dispatched_at: null })],
      FOLDERS,
      {},
      WRITABLE,
    );

    await selectRows(user, ['i1', 't1']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(await screen.findByText('Dispatched 2 items')).toBeInTheDocument();
    expect(screen.queryByText(/to the wiki/)).toBeNull();
  });

  it('a failed send puts every idea back, still selected', async () => {
    mockReducedMotion(true);
    mockSendItemsToWiki.mockRejectedValue(new Error('502'));
    const user = userEvent.setup();
    renderInbox([idea('i1'), idea('i2')], FOLDERS, {}, WRITABLE);

    await selectRows(user, ['i1', 'i2']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(await screen.findByText("2 of 2 couldn't be dispatched")).toBeInTheDocument();
    expect(mockSendItemsToWiki).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('2 selected');
    expect(screen.getByRole('button', { name: /deselect "i1"/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /deselect "i2"/i })).toBeInTheDocument();
    expect(screen.queryByText(/to the wiki/)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Research rows — Classify as Research, and Dispatch sends every question to the Reader
// ---------------------------------------------------------------------------

/** A research row — an open question bound for a written-up report in the Reader. */
function question(id: string): Item {
  return makeItem(id, { item_type: 'research' });
}

describe('research in the bulk bar', () => {
  const WRITABLE = true;
  const CONFIGURED = true;

  it('offers Research after Knowledge in Classify as when both destinations are connected', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1')], FOLDERS, {}, WRITABLE, CONFIGURED);

    await selectRows(user, ['u1']);

    expect(await classifyEntries(user)).toEqual(['Task', 'Code', 'Knowledge', 'Research']);
  });

  it('offers Research straight after Code when only research is connected', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1')], FOLDERS, {}, !WRITABLE, CONFIGURED);

    await selectRows(user, ['u1']);

    expect(await classifyEntries(user)).toEqual(['Task', 'Code', 'Research']);
  });

  it('offers no Research when research is not connected', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1')], FOLDERS, {}, WRITABLE, !CONFIGURED);

    await selectRows(user, ['u1']);

    expect(await classifyEntries(user)).toEqual(['Task', 'Code', 'Knowledge']);
  });

  it('Classify → Research sends every row the research clear-set', async () => {
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(makeItem(id, { item_type: 'research' })),
    );
    const user = userEvent.setup();
    renderInbox(
      [makeItem('u1'), makeItem('t1', { item_type: 'task', due_date: '2026-08-14' })],
      FOLDERS,
      {},
      !WRITABLE,
      CONFIGURED,
    );

    await selectRows(user, ['u1', 't1']);
    await pickFromMenu(user, /classify as/i, /^research$/i);

    const clears = {
      item_type: 'research',
      due_date: null,
      due_time: null,
      recurrence: null,
      intended_project_id: null,
      intended_epic_id: null,
      folder_id: null,
    };
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('u1', clears);
    });
    expect(mockUpdateItem).toHaveBeenCalledWith('t1', clears);
  });

  it('names a research row with a subtask: "1 not ready — 1 has subtasks"', async () => {
    const user = userEvent.setup();
    renderInbox(
      [question('q'), makeItem('child', { item_type: 'task', parent_id: 'q' })],
      FOLDERS,
      {},
      !WRITABLE,
      CONFIGURED,
    );

    await selectRows(user, ['q']);

    expect(screen.getByRole('status')).toHaveTextContent('1 not ready — 1 has subtasks');
  });

  it('names questions on an instance with no research Routine: "3 not ready — 3 research not connected"', async () => {
    const user = userEvent.setup();
    renderInbox([question('q1'), question('q2'), question('q3')]);

    await selectRows(user, ['q1', 'q2', 'q3']);

    expect(screen.getByRole('status')).toHaveTextContent('3 not ready — 3 research not connected');
    expect(screen.getByRole('button', { name: 'Dispatch' })).toBeDisabled();
  });

  it('dispatches every question in ONE request and toasts "Sent 3 questions to research" linked to the Reader', async () => {
    mockReducedMotion(true);
    mockSendItemsToResearch.mockResolvedValue({ posts: [] });
    const user = userEvent.setup();
    renderInbox([question('q1'), question('q2'), question('q3')], FOLDERS, {}, false, CONFIGURED);

    await selectRows(user, ['q1', 'q2', 'q3']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(
      await screen.findByRole('link', { name: 'Sent 3 questions to research' }),
    ).toHaveAttribute('href', '/reader');
    expect(mockSendItemsToResearch).toHaveBeenCalledTimes(1);
    expect(mockSendItemsToResearch).toHaveBeenCalledWith({ ids: ['q1', 'q2', 'q3'] });
    for (const id of ['q1', 'q2', 'q3']) expect(screen.queryByText(id)).not.toBeInTheDocument();
  });

  it('says "Sent 1 question to research" for one', async () => {
    mockReducedMotion(true);
    mockSendItemsToResearch.mockResolvedValue({ posts: [] });
    const user = userEvent.setup();
    renderInbox([question('q1'), question('q2')], FOLDERS, {}, false, CONFIGURED);

    await selectRows(user, ['q1']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(
      await screen.findByRole('link', { name: 'Sent 1 question to research' }),
    ).toHaveAttribute('href', '/reader');
  });

  it('sends more than five questions in requests of at most five and counts them all', async () => {
    mockReducedMotion(true);
    mockSendItemsToResearch.mockResolvedValue({ posts: [] });
    const ids = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'];
    const user = userEvent.setup();
    renderInbox(
      ids.map((id) => question(id)),
      FOLDERS,
      {},
      false,
      CONFIGURED,
    );

    await selectRows(user, ids);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(
      await screen.findByRole('link', { name: 'Sent 6 questions to research' }),
    ).toBeInTheDocument();
    expect(mockSendItemsToResearch).toHaveBeenCalledTimes(2);
    expect(mockSendItemsToResearch).toHaveBeenNthCalledWith(1, { ids: ids.slice(0, 5) });
    expect(mockSendItemsToResearch).toHaveBeenNthCalledWith(2, { ids: ids.slice(5) });
  });

  it('still toasts "Sent 1 question to research" when the Routine refused the start', async () => {
    // The 200 carries a failed post: the question left the Inbox and the Reader says what
    // happened, so the toast neither changes nor becomes an error.
    mockReducedMotion(true);
    mockSendItemsToResearch.mockResolvedValue({
      posts: [makeResearchPost({ research_state: 'failed', research_error: 'Routine refused' })],
    });
    const user = userEvent.setup();
    renderInbox([question('q1')], FOLDERS, {}, false, CONFIGURED);

    await selectRows(user, ['q1']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(
      await screen.findByRole('link', { name: 'Sent 1 question to research' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/couldn't be dispatched/)).toBeNull();
  });

  it('reads "Dispatched n items", with no link, when a task went too', async () => {
    mockReducedMotion(true);
    mockSendItemsToResearch.mockResolvedValue({ posts: [] });
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(
        makeItem(id, { item_type: 'task', folder_id: 'f1', dispatched_at: '2025-01-02T00:00:00Z' }),
      ),
    );
    const user = userEvent.setup();
    renderInbox(
      [question('q1'), makeItem('t1', { item_type: 'task', folder_id: 'f1', dispatched_at: null })],
      FOLDERS,
      {},
      false,
      CONFIGURED,
    );

    await selectRows(user, ['q1', 't1']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(await screen.findByText('Dispatched 2 items')).toBeInTheDocument();
    expect(screen.queryByText(/to research/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Dispatched 2 items' })).toBeNull();
  });

  it('reads "Dispatched n items" when an idea went alongside the question', async () => {
    mockReducedMotion(true);
    mockSendItemsToResearch.mockResolvedValue({ posts: [] });
    mockSendItemsToWiki.mockResolvedValue({ sent: ['i1'] });
    const user = userEvent.setup();
    renderInbox([question('q1'), idea('i1')], FOLDERS, {}, WRITABLE, CONFIGURED);

    await selectRows(user, ['q1', 'i1']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(await screen.findByText('Dispatched 2 items')).toBeInTheDocument();
    expect(screen.queryByText(/to research|to the wiki/)).toBeNull();
  });

  it('a failed send puts every question back, still selected', async () => {
    mockReducedMotion(true);
    mockSendItemsToResearch.mockRejectedValue(new Error('502'));
    const user = userEvent.setup();
    renderInbox([question('q1'), question('q2')], FOLDERS, {}, false, CONFIGURED);

    await selectRows(user, ['q1', 'q2']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(await screen.findByText("2 of 2 couldn't be dispatched")).toBeInTheDocument();
    expect(mockSendItemsToResearch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('2 selected');
    expect(screen.getByRole('button', { name: /deselect "q1"/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /deselect "q2"/i })).toBeInTheDocument();
    expect(screen.queryByText(/to research/)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Article rows — Classify as Article, and Dispatch sends every link to the Reader
// ---------------------------------------------------------------------------

/** An article row — a link bound for the Reader. */
function article(id: string, overrides: Partial<Item> = {}): Item {
  return makeItem(id, {
    item_type: 'article',
    source_url: `https://example.com/${id}`,
    ...overrides,
  });
}

describe('articles in the bulk bar', () => {
  const CONNECTED = true;

  /** The Inbox with Instapaper connected (or not) and nothing else. */
  function renderArticles(items: Item[], instapaperConfigured = CONNECTED) {
    mockReducedMotion(true);
    renderInbox(items, FOLDERS, {}, false, false, instapaperConfigured);
  }

  it('offers Article last in Classify as when Instapaper is connected', async () => {
    const user = userEvent.setup();
    renderInbox([makeItem('u1')], FOLDERS, {}, true, true, CONNECTED);

    await selectRows(user, ['u1']);

    expect(await classifyEntries(user)).toEqual([
      'Task',
      'Code',
      'Knowledge',
      'Research',
      'Article',
    ]);
  });

  it('offers no Article when Instapaper is not connected', async () => {
    const user = userEvent.setup();
    renderArticles([makeItem('u1')], !CONNECTED);

    await selectRows(user, ['u1']);

    expect(await classifyEntries(user)).toEqual(['Task', 'Code']);
  });

  it('classifies the selection as Article', async () => {
    mockUpdateItem.mockImplementation((id) => Promise.resolve(article(id)));
    const user = userEvent.setup();
    renderArticles([makeItem('u1')]);

    await selectRows(user, ['u1']);
    await pickFromMenu(user, /classify as/i, /^article$/i);

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ item_type: 'article' }),
      );
    });
  });

  it('dispatches every article in one request and says they land within a few minutes', async () => {
    mockSendArticles.mockResolvedValue({ sent: ['a1', 'a2'], unsent: [] });
    const user = userEvent.setup();
    renderArticles([article('a1'), article('a2')]);

    await selectRows(user, ['a1', 'a2']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(
      await screen.findByRole('link', {
        name: 'Sent 2 articles to Reader — they land within a few minutes',
      }),
    ).toHaveAttribute('href', '/reader');
    expect(mockSendArticles).toHaveBeenCalledWith({ ids: ['a1', 'a2'] });
    expect(screen.queryByText('a1')).not.toBeInTheDocument();
  });

  it('counts only what went, and keeps the refused article selected with its reason', async () => {
    mockSendArticles.mockResolvedValue({
      sent: ['a1'],
      unsent: [{ id: 'a2', reason: 'Instapaper refused the link' }],
    });
    const user = userEvent.setup();
    renderArticles([article('a1'), article('a2')]);

    await selectRows(user, ['a1', 'a2']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(
      await screen.findByText("1 of 2 couldn't be dispatched — Instapaper refused the link"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', {
        name: 'Sent 1 article to Reader — it lands within a few minutes',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('1 selected');
    expect(screen.getByRole('button', { name: /deselect "a2"/i })).toBeInTheDocument();
  });

  it('reads "Dispatched n items", with no link, when a task went too', async () => {
    mockSendArticles.mockResolvedValue({ sent: ['a1'], unsent: [] });
    mockUpdateItem.mockImplementation((id) =>
      Promise.resolve(
        makeItem(id, { item_type: 'task', folder_id: 'f1', dispatched_at: '2025-01-02T00:00:00Z' }),
      ),
    );
    const user = userEvent.setup();
    renderArticles([
      article('a1'),
      makeItem('t1', { item_type: 'task', folder_id: 'f1', dispatched_at: null }),
    ]);

    await selectRows(user, ['a1', 't1']);
    await user.click(screen.getByRole('button', { name: 'Dispatch' }));

    expect(await screen.findByText('Dispatched 2 items')).toBeInTheDocument();
    expect(screen.queryByText(/to Reader/)).toBeNull();
  });

  it('says what each unready article is missing', async () => {
    const user = userEvent.setup();
    renderArticles([
      article('a1', { source_url: null }),
      article('a2', { source_url: 'https://example.com/1 https://example.com/2' }),
    ]);

    await selectRows(user, ['a1', 'a2']);

    expect(
      screen.getByText('2 not ready — 1 needs a link, 1 has more than one link'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dispatch' })).toBeDisabled();
  });
});
