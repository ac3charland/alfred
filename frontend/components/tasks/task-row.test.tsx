import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';

import * as apiClient from '@/lib/api-client';
import { addDays, todayISODate } from '@/lib/date-utils';
import { pinClock } from '@/lib/pin-clock';
import { DEPARTURE_MS } from '@/lib/stores/departing-items-store';
import type { TaskScope } from '@/lib/stores/tasks-store';
import { DISPATCH_READY_LABEL } from '@/lib/tasks/dispatch';
import { renderWithProviders } from '@/lib/test-utils';
import { buildTree, tempId } from '@/lib/tree';
import type { Epic, Folder, Item, Project } from '@/lib/types';

import { InboxSelectToggle } from './inbox-bulk-bar';
import { TaskList } from './task-list';
import { TaskRow } from './task-row';

pinClock('2026-07-28T12:00:00.000Z');

// Capture the realtime UPDATE handler TasksProvider subscribes, so a classifier verdict can be
// driven all the way from the stream into these rows without a live Realtime channel. (Overrides
// the no-op stub from jest.setup.ts — a file-level mock wins.)
let mockRealtimeHandler: ((payload: { new: Item }) => void) | undefined;
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = {
      on: (_event: string, _filter: unknown, handler: (payload: never) => void) => {
        mockRealtimeHandler = handler as (payload: { new: Item }) => void;
        return channel;
      },
      subscribe: () => channel,
    };
    return {
      realtime: { setAuth: () => Promise.resolve() },
      channel: () => channel,
      removeChannel: () => Promise.resolve('ok'),
    };
  },
}));

// api-client is the seam the store calls; mock it so tests never hit the network.
jest.mock('@/lib/api-client');
const mockCreateItem = jest.mocked(apiClient.createItem);
const mockCompleteTask = jest.mocked(apiClient.completeTask);
const mockUpdateItem = jest.mocked(apiClient.updateItem);
const mockDeleteItem = jest.mocked(apiClient.deleteItem);
const mockMoveToInbox = jest.mocked(apiClient.moveToInbox);
// The gate (GateDialog) reads projects/epics from the CodeProvider and routes the send
// through the store's convertTaskToCode, which calls enterCodeModule under the hood.
const mockEnterCodeModule = jest.mocked(apiClient.enterCodeModule);
// The epic conversion (ALF-129) routes through the code store's convertToCodeEpic, which
// calls this endpoint under the hood.
const mockConvertToCodeEpic = jest.mocked(apiClient.convertToCodeEpic);
// A knowledge dispatch sends its ids to the wiki in one request.
const mockSendItemsToWiki = jest.mocked(apiClient.sendItemsToWiki);
// A research dispatch sends its ids to the Reader's research route in one request per five.
const mockSendItemsToResearch = jest.mocked(apiClient.sendItemsToResearch);
const mockSendArticles = jest.mocked(apiClient.sendArticles);

/** Fixed residency stamp for a seeded FILED item — fixtures pin the clock, never read it. */
const DISPATCHED_AT = '2025-01-01T11:00:00Z';

const BASE_ITEM: Item = {
  id: 'item-1',
  title: 'Write tests',
  notes: null,
  source_url: null,
  item_type: 'task',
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

const CHILD_ITEM: Item = {
  ...BASE_ITEM,
  id: 'item-2',
  title: 'Write unit tests',
  parent_id: 'item-1',
  created_at: '2025-01-01T11:00:00Z',
};

const GRANDCHILD_ITEM: Item = {
  ...BASE_ITEM,
  id: 'item-3',
  title: 'Write edge case tests',
  parent_id: 'item-2',
  created_at: '2025-01-01T12:00:00Z',
};

// A second root inbox item, for the "only one inline input open at a time" cross-row tests.
const SECOND_ITEM: Item = {
  ...BASE_ITEM,
  id: 'item-9',
  title: 'Second task',
  created_at: '2025-01-01T09:00:00Z',
};

const COMPLETED_ITEM: Item = { ...BASE_ITEM, status: 'completed' };
// Filed AND dispatched — a fixture that carries a folder is one a human actually put there.
const COMPLETED_FOLDER_ITEM: Item = {
  ...BASE_ITEM,
  status: 'completed',
  folder_id: 'folder-1',
  dispatched_at: DISPATCHED_AT,
};

const FOLDER: Folder = {
  description: null,
  id: 'folder-1',
  name: 'Work',
  created_at: '2025-01-01T09:00:00Z',
  sort_order: 1,
};

/** A second folder, so a "Move to…" pick lands somewhere the row isn't already. */
const ARCHIVE: Folder = {
  description: null,
  id: 'folder-2',
  name: 'Archive',
  created_at: '2025-01-01T09:30:00Z',
  sort_order: 2,
};

/** The folder view "Move to…" still serves: an item filed in Archive, with its subtree. */
const FILED_ITEM: Item = { ...BASE_ITEM, folder_id: ARCHIVE.id, dispatched_at: DISPATCHED_AT };
const FILED_CHILD: Item = { ...CHILD_ITEM, folder_id: ARCHIVE.id, dispatched_at: DISPATCHED_AT };
const FILED_GRANDCHILD: Item = {
  ...GRANDCHILD_ITEM,
  folder_id: ARCHIVE.id,
  dispatched_at: DISPATCHED_AT,
};
/** The Archive folder view — where a filed row's menu is exercised. */
const ARCHIVE_VIEW = {
  scope: { type: 'folder', folderId: ARCHIVE.id } as const,
  folders: [FOLDER, ARCHIVE],
};

/**
 * Render rows through TaskList, seeding the flat item list into the store. Rows come from
 * the scoped selector, so changing an item's status/folder (complete/move) filters it out
 * of the view — exactly as in the app. Defaults to the inbox view.
 */
function renderTasks(
  items: Item[],
  options: {
    folders?: Folder[];
    scope?: TaskScope;
    projects?: Project[];
    epics?: Epic[];
    wiki?: { writable: boolean };
    researchConfigured?: boolean;
    instapaperConfigured?: boolean;
  } = {},
) {
  return renderWithProviders(<TaskList scope={options.scope ?? { type: 'inbox' }} />, {
    tasks: items,
    folders: options.folders ?? [],
    projects: options.projects ?? [],
    epics: options.epics ?? [],
    wiki: options.wiki ?? { writable: false },
    researchConfigured: options.researchConfigured ?? false,
    instapaperConfigured: options.instapaperConfigured ?? false,
  });
}

/**
 * The Inbox with select mode available: the header toggle over a selectable list. Press
 * "Select" to enter multi-edit mode, where every root row becomes one toggle button.
 */
function renderSelectableInbox(items: Item[], wikiWritable = false, researchConfigured = false) {
  return renderWithProviders(
    <>
      <InboxSelectToggle />
      <TaskList scope={{ type: 'inbox' }} selectable />
    </>,
    { tasks: items, wiki: { writable: wikiWritable }, researchConfigured },
  );
}

const COMPLETED = { scope: { type: 'completed' } as const };

/** The <li> for the root row carrying `title`, for scoping within() queries. */
function rowFor(title: string): HTMLElement {
  const li = screen.getByText(title).closest('li');
  if (!li) throw new Error(`no row found for "${title}"`);
  return li;
}

/** The row body inside `title`'s row — the element the highlight rings land on. */
function rowBody(title: string): HTMLElement {
  return within(rowFor(title)).getByTestId('task-row-body');
}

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

/** The collapse wrapper that owns a row's completion exit (the grid-rows transition). */
function collapseWrapperFor(title: string): HTMLElement {
  const li = screen.getByText(title).closest('li');
  if (!li) throw new Error('task row <li> not found');
  const wrapper = li.querySelector<HTMLElement>('[data-testid="task-collapse"]');
  if (!wrapper) throw new Error('collapse wrapper not found');
  return wrapper;
}

/**
 * Dispatch a bubbling `transitionend` carrying a `propertyName`. jsdom has no
 * `TransitionEvent`, so `fireEvent.transitionEnd(el, { propertyName })` silently drops
 * it — build the event by hand and define the prop so the handler's guard is exercised.
 */
function fireTransitionEnd(element: HTMLElement, propertyName: string): void {
  const event = new Event('transitionend', { bubbles: true });
  Object.defineProperty(event, 'propertyName', { value: propertyName });
  fireEvent(element, event);
}

/**
 * Finish a row's collapse. jsdom doesn't run CSS transitions, so completion tests fire
 * the wrapper's `grid-template-rows` `transitionend` by hand to stand in for the height
 * collapse finishing — that's what commits the completion.
 */
function endCollapse(title: string): void {
  fireTransitionEnd(collapseWrapperFor(title), 'grid-template-rows');
}

/**
 * Activate a top-level actions-menu item by its accessible name, order-independently.
 * Radix portals the menu and sets `pointer-events:none` on the body, so `user.click()`
 * on a portal item is blocked — keyboard nav is the way in. The menu's exact item order
 * shifts as items gate on item_type (e.g. the "Convert to Code Story…" entry), so this
 * presses ArrowDown until the wanted item has focus rather than counting positions.
 *
 * Assumes the menu is already open (the caller clicked "More actions" and awaited the
 * menu). Throws if the item never gains focus within the menu's length.
 */
async function activateMenuItem(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp,
): Promise<void> {
  const target = screen.getByRole('menuitem', { name });
  // Cap the walk at the number of menu items so a missing item fails fast.
  const itemCount = screen.getAllByRole('menuitem').length;
  for (let index = 0; index < itemCount; index += 1) {
    if (document.activeElement === target) break;
    await user.keyboard('[ArrowDown]');
  }
  expect(target).toHaveFocus();
  await user.keyboard('[Enter]');
}

/** Open the ⋯ menu of the row carrying `title`. */
async function openMenuFor(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(within(rowFor(title)).getByRole('button', { name: /more actions/i }));
  await screen.findByRole('menu');
}

/** Expand the parent's subtree so its child rows render. */
async function expandRow(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(within(rowFor(title)).getByRole('button', { name: /expand subtasks/i }));
}

/** Open a row's actions menu and choose "Delete". */
async function chooseDelete(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(screen.getByRole('button', { name: /more actions/i }));
  await screen.findByRole('menu');
  await activateMenuItem(user, /^delete$/i);
}

/** Choose "Delete" on an Inbox row and confirm it in the dialog that opens. */
async function confirmDelete(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await chooseDelete(user);
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }),
  );
}

/**
 * Focus a submenu trigger by name (order-independently, like `activateMenuItem`) and open
 * it with ArrowRight, leaving its first item focused. Returns once the submenu is open.
 */
async function openSubmenu(user: ReturnType<typeof userEvent.setup>, name: RegExp): Promise<void> {
  const trigger = screen.getByRole('menuitem', { name });
  const itemCount = screen.getAllByRole('menuitem').length;
  for (let index = 0; index < itemCount; index += 1) {
    if (document.activeElement === trigger) break;
    await user.keyboard('[ArrowDown]');
  }
  expect(trigger).toHaveFocus();
  await user.keyboard('[ArrowRight]');
}

/**
 * Open a row's ⋯ menu, then the label submenu behind `label`, and wait for `firstOption`.
 * Hovering the sub-trigger rather than walking to it keeps this independent of the menu's
 * per-type shape, which is exactly what the label-group tests vary.
 */
async function openLabelSubmenu(
  user: ReturnType<typeof userEvent.setup>,
  label: RegExp,
  firstOption: string,
): Promise<void> {
  await user.click(screen.getByRole('button', { name: /more actions/i }));
  await screen.findByRole('menu');
  await user.hover(screen.getByRole('menuitem', { name: label }));
  await user.keyboard('[ArrowRight]');
  await screen.findByRole('menuitem', { name: firstOption });
}

/** Step down `steps` entries from an open submenu's focused first item, then select. */
async function pickSubmenuOption(
  user: ReturnType<typeof userEvent.setup>,
  steps: number,
): Promise<void> {
  for (let index = 0; index < steps; index += 1) await user.keyboard('[ArrowDown]');
  await user.keyboard('[Enter]');
}

/** The visible entry names of whatever menu items are currently rendered. */
function menuEntryNames(): string[] {
  return screen
    .getAllByRole('menuitem')
    .map((item) => item.textContent)
    .filter((text) => text !== '');
}

// ---------------------------------------------------------------------------
// Due-date helpers
// ---------------------------------------------------------------------------

/**
 * Returns a YYYY-MM-DD string for the given local calendar date. After the
 * parseDueDate fix in date-utils, YYYY-MM-DD strings are treated as local
 * midnight, so no UTC-offset adjustment is needed here.
 */
function localDueDate(year: number, month0: number, day: number): string {
  return `${String(year)}-${String(month0 + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Returns the due_date ISO string that formatDueDate() will treat as offsetDays
 * from today (0 = Today, 1 = Tomorrow, -1 = Yesterday).
 *
 * Uses a full datetime ISO string (not a date-only string) so that:
 *  - The "Today" check (toDateString equality) works at any time of day.
 *  - The diffDays check (Math.ceil of ms delta / 24h) reliably gives ±1.
 *
 * For ±1: shifting exactly ±24 h from now gives ceil(±24h/24h) = ±1, and the
 * toDateString will be the adjacent day's (not today's). This is robust at any
 * time of day, unlike YYYY-MM-DD strings that are parsed as UTC midnight and can
 * land in the wrong local day near local midnight.
 */
function dueForDayOffset(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000).toISOString();
}

/**
 * Today's local calendar date as a date-only YYYY-MM-DD string — the exact format the
 * DB stores due dates in. parseDueDate reads it as local midnight, which lands it in the
 * "due today" band (unlike a full datetime, which reads as a later moment on the same day).
 */
function todayLocalYMD(): string {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

describe('TaskRow', () => {
  it('renders the task title', () => {
    renderTasks([BASE_ITEM]);
    expect(screen.getByText('Write tests')).toBeInTheDocument();
  });

  it('renders the completion checkbox with "complete" label for active tasks', () => {
    renderTasks([BASE_ITEM]);
    expect(
      screen.getByRole('button', { name: /mark "Write tests" complete/i }),
    ).toBeInTheDocument();
  });

  it('renders checkbox with "active" label in the completed view', () => {
    renderTasks([COMPLETED_ITEM], COMPLETED);
    expect(screen.getByRole('button', { name: /mark "Write tests" active/i })).toBeInTheDocument();
  });

  it('renders checkbox as checked (teal fill) in the completed view', () => {
    renderTasks([COMPLETED_ITEM], COMPLETED);
    expect(screen.getByRole('button', { name: /mark "Write tests" active/i })).toHaveClass(
      'bg-accent-teal',
    );
  });

  it('expand/collapse toggle reserves no space on mobile when there are no children', () => {
    renderTasks([BASE_ITEM]);
    const toggle = screen.getByRole('button', { name: /expand subtasks/i });
    // Mobile: removed from layout entirely (not just invisible), so the title shifts left.
    expect(toggle).toHaveClass('hidden');
    // md+: still an invisible spacer, keeping titles aligned across rows (desktop unchanged).
    expect(toggle).toHaveClass('md:invisible');
  });

  it('expand toggle is visible and reserves its column when node has children', () => {
    renderTasks([BASE_ITEM, CHILD_ITEM]);
    const toggle = screen.getByRole('button', { name: /expand subtasks/i });
    expect(toggle).not.toHaveClass('hidden');
    expect(toggle).not.toHaveClass('invisible');
  });

  it('shows child tasks when the expand toggle is clicked', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM, CHILD_ITEM]);

    await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

    // Subtask list is in the accessibility tree (aria-hidden removed) when expanded
    expect(screen.getByRole('list', { name: 'Subtasks' })).toBeInTheDocument();
  });

  it('hides child tasks when expanded and then collapsed', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM, CHILD_ITEM]);

    await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
    expect(screen.getByRole('list', { name: 'Subtasks' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /collapse subtasks/i }));
    // Subtask list is removed from the accessibility tree (aria-hidden) when collapsed;
    // the DOM node stays mounted for the height/opacity exit animation.
    expect(screen.queryByRole('list', { name: 'Subtasks' })).not.toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Editing a parent's metadata opens the meta panel (a sibling of the subtree), so it
  // must NOT expand the subtask tree. Only "Add subtask" — whose form lives inside the
  // subtree — expands it.
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Active task completion — animated exit, THEN optimistic removal
  //
  // Completing an active task plays a checkbox pop + height collapse, and only calls
  // completeTask once the collapse transition ends (the row stays visible meanwhile so
  // the exit can play). jsdom doesn't run CSS transitions, so we drive the collapse's
  // transitionend by hand (endCollapse). Under reduced motion there's no animation, so
  // completion is immediate — see the "reduced motion" block below.
  // ---------------------------------------------------------------------------

  it('shows the checkbox as checked the instant it is clicked (before the row leaves)', async () => {
    mockCompleteTask.mockResolvedValue({ completed: [], spawned: null });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    const checkbox = screen.getByRole('button', { name: /mark "Write tests" complete/i });
    await user.click(checkbox);

    // Immediate, snappy feedback: the checkbox fills and the row is still present,
    // animating out (not removed yet).
    expect(checkbox).toHaveClass('bg-accent-teal');
    expect(checkbox).toHaveClass('animate-check-pop');
    expect(screen.getByText('Write tests')).toBeInTheDocument();
  });

  it('does NOT call completeTask until the collapse transition ends', async () => {
    mockCompleteTask.mockResolvedValue({ completed: [], spawned: null });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));

    expect(mockCompleteTask).not.toHaveBeenCalled();
  });

  it('does not let an unrelated transition on the wrapper commit the completion', async () => {
    mockCompleteTask.mockResolvedValue({ completed: [], spawned: null });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));
    // Only the grid-template-rows transition commits — a different property must not.
    fireTransitionEnd(collapseWrapperFor('Write tests'), 'opacity');

    expect(mockCompleteTask).not.toHaveBeenCalled();
  });

  it('does not let a child transition (e.g. the title colour fade) commit the completion', async () => {
    mockCompleteTask.mockResolvedValue({ completed: [], spawned: null });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    const checkbox = screen.getByRole('button', { name: /mark "Write tests" complete/i });
    await user.click(checkbox);
    // A child's transitionend bubbles to the wrapper; only the wrapper's own collapse counts.
    fireTransitionEnd(checkbox, 'grid-template-rows');

    expect(mockCompleteTask).not.toHaveBeenCalled();
  });

  it('calls completeTask and removes the task once the collapse transition ends', async () => {
    mockCompleteTask.mockResolvedValue({ completed: [], spawned: null });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));
    endCollapse('Write tests');

    await waitFor(() => {
      expect(mockCompleteTask).toHaveBeenCalledWith('item-1');
    });
    expect(screen.queryByText('Write tests')).not.toBeInTheDocument();
  });

  it('restores the task when completeTask fails after the animation', async () => {
    mockCompleteTask.mockRejectedValue(new Error('Network error'));
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));
    endCollapse('Write tests');

    expect(await screen.findByText('Write tests')).toBeInTheDocument();
  });

  describe('reduced motion', () => {
    it('completes immediately on click, with no animation to wait on', async () => {
      mockReducedMotion(true);
      mockCompleteTask.mockResolvedValue({ completed: [], spawned: null });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));

      await waitFor(() => {
        expect(mockCompleteTask).toHaveBeenCalledWith('item-1');
      });
      expect(screen.queryByText('Write tests')).not.toBeInTheDocument();
    });

    it('removes the task from the view immediately on click', async () => {
      mockReducedMotion(true);
      mockCompleteTask.mockImplementation(() => new Promise(() => {}));
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));

      expect(screen.queryByText('Write tests')).not.toBeInTheDocument();
    });
  });

  it('opens the cascade modal when checkbox is clicked on a task with children', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM, CHILD_ITEM]);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));

    expect(await screen.findByText(/complete with subtasks/i)).toBeInTheDocument();
  });

  it('does NOT call completeTask directly when the cascade modal opens', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM, CHILD_ITEM]);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));
    await screen.findByText(/complete with subtasks/i);

    expect(mockCompleteTask).not.toHaveBeenCalled();
  });

  it('skips the cascade modal and completes directly when every descendant is already completed', async () => {
    // A parent whose only subtask is already completed: completing it cascades nothing new,
    // so there is nothing to warn about (ALF-73).
    mockReducedMotion(true);
    const completedChild: Item = { ...CHILD_ITEM, status: 'completed' };
    const user = userEvent.setup();
    renderTasks([BASE_ITEM, completedChild]);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));

    expect(screen.queryByText(/complete with subtasks/i)).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockCompleteTask).toHaveBeenCalledWith('item-1');
    });
  });

  // ---------------------------------------------------------------------------
  // Completed view — uncomplete
  // ---------------------------------------------------------------------------

  it('calls updateItem with status:active when uncompleting', async () => {
    mockUpdateItem.mockResolvedValue({ ...COMPLETED_ITEM, status: 'active' });
    const user = userEvent.setup();
    renderTasks([COMPLETED_ITEM], COMPLETED);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" active/i }));

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { status: 'active' });
    });
  });

  it('removes the task from the completed view immediately when uncompleting', async () => {
    mockUpdateItem.mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    renderTasks([COMPLETED_ITEM], COMPLETED);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" active/i }));

    expect(screen.queryByText('Write tests')).not.toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Completed view — parent context label
  // ---------------------------------------------------------------------------

  it('shows the folder name under a completed root item', () => {
    renderTasks([COMPLETED_FOLDER_ITEM], { ...COMPLETED, folders: [FOLDER] });
    expect(screen.getByText('Work')).toBeInTheDocument();
  });

  it('shows "Inbox" under a completed root item with no folder', () => {
    renderTasks([COMPLETED_ITEM], COMPLETED);
    expect(screen.getByText('Inbox')).toBeInTheDocument();
  });

  it('shows "Inbox" under a completed root that carries a folder it was never dispatched to', () => {
    renderTasks([{ ...COMPLETED_FOLDER_ITEM, dispatched_at: null }], {
      ...COMPLETED,
      folders: [FOLDER],
    });
    expect(screen.getByText('Inbox')).toBeInTheDocument();
    expect(screen.queryByText('Work')).not.toBeInTheDocument();
  });

  it('does not show parent label in the inbox view', () => {
    renderTasks([BASE_ITEM], { folders: [FOLDER] });
    expect(screen.queryByText('Work')).not.toBeInTheDocument();
    expect(screen.queryByText('Inbox')).not.toBeInTheDocument();
  });

  it('shows the full ancestor breadcrumb under a deeply nested completed item', () => {
    // A → B → C → D → E → F are active (filtered out of the completed view); G is the
    // completed leaf shown as a root row. Its breadcrumb lists every ancestor oldest → youngest.
    const ancestors: Item[] = ['A', 'B', 'C', 'D', 'E', 'F'].map((title, index) => ({
      ...BASE_ITEM,
      id: `anc-${String(index)}`,
      title,
      parent_id: index === 0 ? null : `anc-${String(index - 1)}`,
      status: 'active',
      created_at: `2025-01-01T0${String(index)}:00:00Z`,
    }));
    const leaf: Item = {
      ...BASE_ITEM,
      id: 'leaf-g',
      title: 'G',
      parent_id: 'anc-5',
      status: 'completed',
    };

    renderTasks([...ancestors, leaf], COMPLETED);

    expect(screen.getByText('A > B > C > D > E > F')).toBeInTheDocument();
  });

  it('prefers the ancestor breadcrumb over the folder name for a nested completed item', () => {
    const parent: Item = { ...BASE_ITEM, id: 'p', title: 'Parent', folder_id: 'folder-1' };
    const child: Item = {
      ...BASE_ITEM,
      id: 'ch',
      title: 'Child',
      parent_id: 'p',
      folder_id: 'folder-1',
      status: 'completed',
    };

    renderTasks([parent, child], { ...COMPLETED, folders: [FOLDER] });

    expect(screen.getByText('Parent')).toBeInTheDocument();
    expect(screen.queryByText('Work')).not.toBeInTheDocument();
  });

  it('restores the task when updateItem fails while uncompleting', async () => {
    mockUpdateItem.mockRejectedValue(new Error('Network error'));
    const user = userEvent.setup();
    renderTasks([COMPLETED_ITEM], COMPLETED);

    await user.click(screen.getByRole('button', { name: /mark "Write tests" active/i }));

    expect(await screen.findByText('Write tests')).toBeInTheDocument();
  });

  // ---------------------------------------------------------------------------
  // Other
  // ---------------------------------------------------------------------------

  it('shows due date chip when due_date is present', () => {
    renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31' }]);
    expect(screen.getByRole('button', { name: /due date/i })).toBeInTheDocument();
  });

  it('opens the calendar from the row due-date chip and auto-saves a pick (ALF-94)', async () => {
    mockUpdateItem.mockResolvedValue(BASE_ITEM);
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, due_date: '2025-07-02' }]);

    // The row badge itself is now clickable — no need to open the detail panel first.
    await user.click(screen.getByRole('button', { name: 'Due date: 2025-07-02' }));
    await user.click(await screen.findByRole('button', { name: 'July 10, 2025' }));

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: '2025-07-10' });
    });
  });

  // ---------------------------------------------------------------------------
  // Deletion — animate-then-commit (same exit mechanism as completion). Choosing
  // "Delete" fades the row out and collapses its height (pulling the rows below up);
  // deleteItem only fires once that collapse transition ends. jsdom doesn't run CSS
  // transitions, so we drive the collapse's transitionend by hand (endCollapse). Under
  // reduced motion there's no animation, so deletion is immediate.
  // ---------------------------------------------------------------------------

  it('fades the row out and does NOT call deleteItem until the collapse ends', async () => {
    mockDeleteItem.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await confirmDelete(user);

    // The row is still present, animating out (fading + collapsing), not removed yet.
    expect(screen.getByText('Write tests')).toBeInTheDocument();
    expect(mockDeleteItem).not.toHaveBeenCalled();
  });

  it('deletes the task once the collapse transition ends', async () => {
    mockDeleteItem.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await confirmDelete(user);
    endCollapse('Write tests');

    await waitFor(() => {
      expect(mockDeleteItem).toHaveBeenCalledWith('item-1');
    });
    expect(screen.queryByText('Write tests')).not.toBeInTheDocument();
  });

  it('does not let an unrelated transition on the wrapper commit the deletion', async () => {
    mockDeleteItem.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await confirmDelete(user);
    // The fade is an opacity transition that bubbles up — only grid-template-rows commits.
    fireTransitionEnd(collapseWrapperFor('Write tests'), 'opacity');

    expect(mockDeleteItem).not.toHaveBeenCalled();
  });

  it('restores the task when deleteItem fails after the animation', async () => {
    mockDeleteItem.mockRejectedValue(new Error('Network error'));
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await confirmDelete(user);
    endCollapse('Write tests');

    expect(await screen.findByText('Write tests')).toBeInTheDocument();
  });

  it('deletes immediately on choose under reduced motion, with no animation to wait on', async () => {
    mockReducedMotion(true);
    mockDeleteItem.mockResolvedValue({ success: true });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await confirmDelete(user);

    await waitFor(() => {
      expect(mockDeleteItem).toHaveBeenCalledWith('item-1');
    });
    expect(screen.queryByText('Write tests')).not.toBeInTheDocument();
  });

  // Delete is a hard delete that takes the subtree with it, so on the Inbox it asks first.
  describe('delete confirmation', () => {
    it('asks before deleting an Inbox item, leaving the row where it is', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await chooseDelete(user);

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveAccessibleName('Delete “Write tests”?');
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      // The row's exit has not started: finishing a collapse commits nothing.
      endCollapse('Write tests');
      expect(mockDeleteItem).not.toHaveBeenCalled();
    });

    it('keeps the item and returns focus to its menu button on Cancel', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await chooseDelete(user);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /more actions/i })).toHaveFocus();
      });
      endCollapse('Write tests');
      expect(mockDeleteItem).not.toHaveBeenCalled();
      expect(screen.getByText('Write tests')).toBeInTheDocument();
    });

    it('counts every descendant, nested and completed ones included', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM, { ...GRANDCHILD_ITEM, status: 'completed' }]);

      await openMenuFor(user, 'Write tests');
      await activateMenuItem(user, /^delete$/i);

      expect(await screen.findByRole('dialog')).toHaveAccessibleDescription(
        'Its 2 subtasks are deleted with it. This can’t be undone.',
      );
    });

    it('asks before deleting a subtask of an Inbox item', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);
      await expandRow(user, 'Write tests');

      await openMenuFor(user, 'Write unit tests');
      await activateMenuItem(user, /^delete$/i);

      expect(await screen.findByRole('dialog')).toHaveAccessibleName('Delete “Write unit tests”?');
      expect(mockDeleteItem).not.toHaveBeenCalled();
    });

    it('asks before deleting a completed subtask of an Inbox item', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, status: 'completed' }]);
      await expandRow(user, 'Write tests');
      await user.click(screen.getByRole('button', { name: /show completed/i }));

      await openMenuFor(user, 'Write unit tests');
      await activateMenuItem(user, /^delete$/i);

      expect(await screen.findByRole('dialog')).toHaveAccessibleName('Delete “Write unit tests”?');
      expect(mockDeleteItem).not.toHaveBeenCalled();
    });

    it('deletes a filed row without asking', async () => {
      mockReducedMotion(true);
      mockDeleteItem.mockResolvedValue({ success: true });
      const user = userEvent.setup();
      renderTasks([FILED_ITEM], ARCHIVE_VIEW);

      await chooseDelete(user);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => {
        expect(mockDeleteItem).toHaveBeenCalledWith('item-1');
      });
    });

    it('deletes from the Completed view without asking', async () => {
      mockReducedMotion(true);
      mockDeleteItem.mockResolvedValue({ success: true });
      const user = userEvent.setup();
      renderTasks([COMPLETED_ITEM], COMPLETED);

      await chooseDelete(user);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => {
        expect(mockDeleteItem).toHaveBeenCalledWith('item-1');
      });
    });
  });

  describe('move to folder', () => {
    // Radix DropdownMenu portals set pointer-events:none on the body, which blocks
    // userEvent.click() on portal items. Keyboard navigation bypasses this; the helpers
    // (activateMenuItem / openSubmenu) walk by item NAME so they're robust to the menu's
    // type-gated ordering. Inside the open "Move to…" submenu, "Inbox" is auto-focused;
    // ArrowDown → the first folder.
    //
    // Since ALF-185 "Move to…" belongs to rows that have already LEFT the Inbox, so these run
    // in a folder view: the fixtures are filed in Archive and move to Work.

    it('truncates a long folder name rather than wrapping it', async () => {
      const user = userEvent.setup();
      renderTasks([FILED_ITEM], ARCHIVE_VIEW);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await openSubmenu(user, /move to…/i);

      const item = screen.getByRole('menuitem', { name: FOLDER.name });
      expect(within(item).getByText(FOLDER.name)).toHaveClass('truncate');
    });

    it('calls updateItem once when moving a leaf task to a folder', async () => {
      mockUpdateItem.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([FILED_ITEM], ARCHIVE_VIEW);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await openSubmenu(user, /move to…/i);
      await user.keyboard('[ArrowDown][Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledTimes(1);
      });
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
        folder_id: 'folder-1',
        dispatched: true,
      });
    });

    it('calls updateItem for parent and all descendants when moving to a folder', async () => {
      mockUpdateItem.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([FILED_ITEM, FILED_CHILD, FILED_GRANDCHILD], ARCHIVE_VIEW);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await openSubmenu(user, /move to…/i);
      await user.keyboard('[ArrowDown][Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledTimes(3);
      });
      expect(mockUpdateItem).toHaveBeenCalledWith('item-3', {
        folder_id: 'folder-1',
        dispatched: true,
      });
      expect(mockUpdateItem).toHaveBeenCalledWith('item-2', {
        folder_id: 'folder-1',
        dispatched: true,
      });
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
        folder_id: 'folder-1',
        dispatched: true,
      });
    });

    it('calls moveToInbox once when moving a leaf task to the inbox', async () => {
      mockMoveToInbox.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([FILED_ITEM], ARCHIVE_VIEW);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await openSubmenu(user, /move to…/i);
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockMoveToInbox).toHaveBeenCalledTimes(1);
      });
      expect(mockMoveToInbox).toHaveBeenCalledWith('item-1');
    });

    it('calls moveToInbox for parent and all descendants when moving to the inbox', async () => {
      mockMoveToInbox.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([FILED_ITEM, FILED_CHILD, FILED_GRANDCHILD], ARCHIVE_VIEW);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await openSubmenu(user, /move to…/i);
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockMoveToInbox).toHaveBeenCalledTimes(3);
      });
      expect(mockMoveToInbox).toHaveBeenCalledWith('item-3');
      expect(mockMoveToInbox).toHaveBeenCalledWith('item-2');
      expect(mockMoveToInbox).toHaveBeenCalledWith('item-1');
    });
  });

  // ---------------------------------------------------------------------------
  // Drag handle removed — the whole row is now the drag surface (see the dnd-kit skill).
  // The drag/re-parent behaviour itself is covered by the pure resolvers + the e2e suite,
  // since jsdom can't measure layout to drive a real drag.
  // ---------------------------------------------------------------------------

  describe('drag handle', () => {
    it('no longer renders a separate grip/drag handle button on a top-level row', () => {
      renderTasks([BASE_ITEM]);
      expect(screen.queryByRole('button', { name: /to a folder/i })).not.toBeInTheDocument();
    });

    it('does not render a drag handle on a subtask row either', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      expect(screen.queryByRole('button', { name: /to a folder/i })).not.toBeInTheDocument();
    });

    it('makes the title non-highlightable so a press-drag on it lifts the row', () => {
      // The whole row is the drag surface, so the title text must not be selectable —
      // select-none stops a press-drag on it from highlighting text instead of dragging.
      renderTasks([BASE_ITEM]);
      expect(screen.getByText('Write tests').closest('div')).toHaveClass('select-none');
    });
  });

  // ---------------------------------------------------------------------------
  // Inline title editing
  // ---------------------------------------------------------------------------

  describe('inline title editing', () => {
    it('enters edit mode on double-click of the title', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));

      expect(screen.getByRole('textbox', { name: /edit title/i })).toBeInTheDocument();
    });

    it('shows the current title value in the edit input', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));

      expect(screen.getByRole('textbox', { name: /edit title/i })).toHaveValue('Write tests');
    });

    it('saves the title and calls updateItem when Enter is pressed', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, title: 'Updated title' });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'Updated title');
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { title: 'Updated title' });
      });
    });

    it('saves the title when the confirm button is clicked', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, title: 'Updated title' });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'Updated title');
      await user.click(screen.getByRole('button', { name: /confirm title/i }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { title: 'Updated title' });
      });
    });

    it('cancels the edit on Escape without calling updateItem', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'Should not save');
      await user.keyboard('[Escape]');

      expect(mockUpdateItem).not.toHaveBeenCalled();
      expect(screen.getByText('Write tests')).toBeInTheDocument();
    });

    it('does not call updateItem when the title is unchanged', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      await user.keyboard('[Enter]');

      expect(mockUpdateItem).not.toHaveBeenCalled();
    });

    it('exits edit mode and shows the new title immediately, before the server responds', async () => {
      // A never-resolving update keeps the request in flight for the assertion window, so
      // the editor must close and the new title show from the optimistic store patch alone
      // — never from awaiting the server (matching the due-date / notes interactions).
      mockUpdateItem.mockImplementation(() => new Promise(() => {}));
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'Optimistic title');
      await user.keyboard('[Enter]');

      expect(screen.getByText('Optimistic title')).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: /edit title/i })).not.toBeInTheDocument();
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { title: 'Optimistic title' });
    });

    it('reverts to the original title if updateItem fails', async () => {
      mockUpdateItem.mockRejectedValue(new Error('Network error'));
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'Broken title');
      await user.keyboard('[Enter]');

      // Edit mode exits immediately (optimistic); the store rolls back the failed update,
      // so the original title is shown again and no edit input remains.
      expect(await screen.findByText('Write tests')).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: /edit title/i })).not.toBeInTheDocument();
    });

    it('shows an error toast and reverts the title when the save fails (ALF-33)', async () => {
      // The full path: a failed write rolls the optimistic title back (store) AND surfaces a
      // human-readable toast in the aria-live viewport (store → ToastProvider → screen).
      mockUpdateItem.mockRejectedValue(new Error('API PATCH /api/items/item-1 failed: 500 boom'));
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'Broken title');
      await user.keyboard('[Enter]');

      // The toast appears with the friendly copy — never the raw HTTP error.
      expect(await screen.findByText("Couldn't save changes")).toBeInTheDocument();
      expect(screen.queryByText(/500/)).not.toBeInTheDocument();
      // The optimistic title reverts to the original.
      expect(screen.getByText('Write tests')).toBeInTheDocument();
    });

    it('exits edit mode after a successful save', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, title: 'New title' });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'New title');
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(screen.queryByRole('textbox', { name: /edit title/i })).not.toBeInTheDocument();
      });
    });

    it('trims leading/trailing whitespace from the title before saving', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, title: 'Trimmed' });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, '  Trimmed  ');
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { title: 'Trimmed' });
      });
    });

    it('does not call updateItem when the new title is only whitespace', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, ' '.repeat(3));
      await user.keyboard('[Enter]');

      // Empty/whitespace title exits edit mode and reverts to original
      expect(mockUpdateItem).not.toHaveBeenCalled();
      // Edit mode is exited (no textbox), original title is shown
      expect(screen.queryByRole('textbox', { name: /edit title/i })).not.toBeInTheDocument();
      expect(screen.getByText('Write tests')).toBeInTheDocument();
    });

    it('focuses the title input when edit mode is entered', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));

      await waitFor(() => {
        expect(screen.getByRole('textbox', { name: /edit title/i })).toHaveFocus();
      });
    });

    it('dismisses and reverts the title when focus moves outside the edit area', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'Draft that gets abandoned');

      await user.click(document.body);

      expect(screen.queryByRole('textbox', { name: /edit title/i })).not.toBeInTheDocument();
      expect(screen.getByText('Write tests')).toBeInTheDocument();
      expect(mockUpdateItem).not.toHaveBeenCalled();
    });

    it('does not dismiss when clicking the confirm-title button (saves instead)', async () => {
      mockUpdateItem.mockResolvedValue({ id: 'item-1', title: 'New title' } as Awaited<
        ReturnType<typeof apiClient.updateItem>
      >);
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const input = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(input);
      await user.type(input, 'New title');
      await user.click(screen.getByRole('button', { name: /confirm title/i }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { title: 'New title' });
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Priority chip (ALF-37)
  // ---------------------------------------------------------------------------

  describe('priority chip', () => {
    it('renders a priority badge for a top-level task with a level set', () => {
      renderTasks([{ ...BASE_ITEM, priority: 'high' }]);
      expect(screen.getByRole('button', { name: 'Priority: High' })).toBeInTheDocument();
    });

    it('renders no priority badge when the task is unprioritised', () => {
      renderTasks([{ ...BASE_ITEM, priority: null }]);
      expect(screen.queryByRole('button', { name: /^Priority:/ })).not.toBeInTheDocument();
    });

    it('renders a priority badge for a subtask with a level set (ALF-63)', async () => {
      const user = userEvent.setup();
      // Parent unprioritised, subtask Medium — so the only Priority chip is the subtask's.
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, priority: 'medium' }]);
      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      expect(screen.getByRole('button', { name: 'Priority: Medium' })).toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // Overdue-subtask badge (ALF-59) — a red tally of the late work hiding inside a
  // task, so a collapsed parent still says "something in here is late".
  // ---------------------------------------------------------------------------

  describe('overdue subtask badge', () => {
    it('tallies an overdue subtask on the collapsed parent row', () => {
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, due_date: dueForDayOffset(-3) }]);
      expect(screen.getByLabelText('1 overdue subtask')).toHaveTextContent('1');
    });

    it('counts overdue subtasks at any depth, not just direct children', () => {
      // The grandchild is overdue and its parent is not — the root still reports it.
      renderTasks([
        BASE_ITEM,
        CHILD_ITEM,
        { ...GRANDCHILD_ITEM, due_date: dueForDayOffset(-2) },
        { ...BASE_ITEM, id: 'item-4', parent_id: 'item-1', due_date: dueForDayOffset(-1) },
      ]);
      expect(screen.getByLabelText('2 overdue subtasks')).toHaveTextContent('2');
    });

    it('renders the tally in the red overdue tone', () => {
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, due_date: dueForDayOffset(-3) }]);
      expect(screen.getByLabelText('1 overdue subtask')).toHaveClass(
        'text-accent-red',
        'border-accent-red/50',
      );
    });

    it('stays visible once the parent is expanded', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, due_date: dueForDayOffset(-3) }]);
      await expandRow(user, 'Write tests');
      expect(screen.getByLabelText('1 overdue subtask')).toBeInTheDocument();
    });

    it('ignores a completed subtask, however overdue it is', () => {
      renderTasks([
        BASE_ITEM,
        { ...CHILD_ITEM, due_date: dueForDayOffset(-3), status: 'completed' },
      ]);
      expect(screen.queryByLabelText(/overdue subtask/i)).not.toBeInTheDocument();
    });

    it('ignores a subtask due today — today is not yet late', () => {
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, due_date: todayLocalYMD() }]);
      expect(screen.queryByLabelText(/overdue subtask/i)).not.toBeInTheDocument();
    });

    it('renders no tally when every subtask is on time', () => {
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, due_date: dueForDayOffset(5) }]);
      expect(screen.queryByLabelText(/overdue subtask/i)).not.toBeInTheDocument();
    });

    it('does not tally the row’s OWN overdue due date — only its subtasks', () => {
      // The parent is overdue and childless: its red due chip already says so.
      renderTasks([{ ...BASE_ITEM, due_date: dueForDayOffset(-3) }]);
      expect(screen.queryByLabelText(/overdue subtask/i)).not.toBeInTheDocument();
    });

    it('tallies on a subtask row that hides an overdue subtask of its own', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM, { ...GRANDCHILD_ITEM, due_date: dueForDayOffset(-2) }]);
      await expandRow(user, 'Write tests');
      // Both the root and the middle row report the single overdue grandchild.
      expect(screen.getAllByLabelText('1 overdue subtask')).toHaveLength(2);
    });
  });

  // ---------------------------------------------------------------------------
  // formatDueDate — month names, Today/Tomorrow/Yesterday
  // ---------------------------------------------------------------------------

  describe('due date formatting', () => {
    it('shows "Today" for a due date matching today', () => {
      renderTasks([{ ...BASE_ITEM, due_date: dueForDayOffset(0) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent('Today');
    });

    it('shows "Tomorrow" for a due date one day in the future', () => {
      renderTasks([{ ...BASE_ITEM, due_date: dueForDayOffset(1) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent('Tomorrow');
    });

    it('shows "Yesterday" for a due date one day in the past', () => {
      renderTasks([{ ...BASE_ITEM, due_date: dueForDayOffset(-1) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent('Yesterday');
    });

    it('shows the abbreviated month name and day for other dates (Jan)', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 0, 20) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Jan 20$/);
    });

    it('shows "Feb" for February', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 1, 10) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Feb 10$/);
    });

    it('shows "Mar" for March', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 2, 5) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Mar 5$/);
    });

    it('shows "Apr" for April', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 3, 8) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Apr 8$/);
    });

    it('shows "May" for May', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 4, 1) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^May 1$/);
    });

    it('shows "Jun" for June', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 5, 20) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Jun 20$/);
    });

    it('shows "Jul" for July', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 6, 4) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Jul 4$/);
    });

    it('shows "Aug" for August', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 7, 25) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Aug 25$/);
    });

    it('shows "Sep" for September', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 8, 10) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Sep 10$/);
    });

    it('shows "Oct" for October', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 9, 31) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Oct 31$/);
    });

    it('shows "Nov" for November', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 10, 11) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Nov 11$/);
    });

    it('shows "Dec" for December', () => {
      renderTasks([{ ...BASE_ITEM, due_date: localDueDate(2026, 11, 25) }]);
      expect(screen.getByRole('button', { name: /due date/i })).toHaveTextContent(/^Dec 25$/);
    });
  });

  // ---------------------------------------------------------------------------
  // isDueDateOverdue — overdue vs future chip styling
  //
  // Uses the same localDueDate/dueForDayOffset helpers defined above to avoid
  // UTC-midnight timezone issues (see the formatDueDate describe block).
  // ---------------------------------------------------------------------------

  describe('due date urgency styling', () => {
    it('applies red (overdue) classes when the due date is in the past', () => {
      // 10 days ago is safely overdue in any timezone
      renderTasks([{ ...BASE_ITEM, due_date: dueForDayOffset(-10) }]);
      const chip = screen.getByRole('button', { name: /due date/i });
      expect(chip).toHaveClass('text-accent-red');
      expect(chip).not.toHaveClass('text-accent-amber', 'text-accent-blue');
    });

    it('applies amber (yellow) classes when the due date is today', () => {
      renderTasks([{ ...BASE_ITEM, due_date: todayLocalYMD() }]);
      const chip = screen.getByRole('button', { name: /due date/i });
      expect(chip).toHaveClass('text-accent-amber');
      expect(chip).not.toHaveClass('text-accent-red', 'text-accent-blue');
    });

    it('applies blue (upcoming) classes when the due date is in the future', () => {
      renderTasks([{ ...BASE_ITEM, due_date: dueForDayOffset(10) }]);
      const chip = screen.getByRole('button', { name: /due date/i });
      expect(chip).toHaveClass('text-accent-blue');
      expect(chip).not.toHaveClass('text-accent-red', 'text-accent-amber');
    });
  });

  // ---------------------------------------------------------------------------
  // Expand/collapse icon rotation (state-driven class)
  // ---------------------------------------------------------------------------

  describe('expand/collapse chevron rotation', () => {
    it('does NOT have rotate-90 class when collapsed', () => {
      renderTasks([BASE_ITEM, CHILD_ITEM]);
      // ChevronRight icon is inside the expand button — find the svg
      const expandBtn = screen.getByRole('button', { name: /expand subtasks/i });
      const svg = expandBtn.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg).not.toHaveClass('rotate-90');
    });

    it('has rotate-90 class when expanded', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      const collapseBtn = screen.getByRole('button', { name: /collapse subtasks/i });
      const svg = collapseBtn.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg).toHaveClass('rotate-90');
    });
  });

  // ---------------------------------------------------------------------------
  // Children count badge — shown only when collapsed and has children
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Due date chip visibility — hidden when editing due date
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // isMetaOpen panel
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Completed checkbox visual state (isCompleted conditional class)
  // ---------------------------------------------------------------------------

  describe('completion checkbox visual state', () => {
    it('active task checkbox does NOT have bg-accent-teal class', () => {
      renderTasks([BASE_ITEM]);
      expect(screen.getByRole('button', { name: /mark "Write tests" complete/i })).not.toHaveClass(
        'bg-accent-teal',
      );
    });

    it('completed task checkbox HAS bg-accent-teal class', () => {
      renderTasks([COMPLETED_ITEM], COMPLETED);
      expect(screen.getByRole('button', { name: /mark "Write tests" active/i })).toHaveClass(
        'bg-accent-teal',
      );
    });

    it('active task does not render the check icon inside the checkbox', () => {
      renderTasks([BASE_ITEM]);
      const checkbox = screen.getByRole('button', { name: /mark "Write tests" complete/i });
      // No SVG inside when active
      expect(within(checkbox).queryByRole('img', { hidden: true })).not.toBeInTheDocument();
    });

    it('completed task renders the check icon inside the checkbox', () => {
      renderTasks([COMPLETED_ITEM], COMPLETED);
      const checkbox = screen.getByRole('button', { name: /mark "Write tests" active/i });
      // SVG check icon present when completed
      expect(checkbox.querySelector('svg')).not.toBeNull();
    });
  });

  // ---------------------------------------------------------------------------
  // isContextRow — only root rows in the completed view get the context label
  // ---------------------------------------------------------------------------

  describe('context label only on root completed rows', () => {
    it('shows no context label for a non-completed row (inbox view, depth=0)', () => {
      renderTasks([BASE_ITEM]);
      expect(screen.queryByText('Inbox')).not.toBeInTheDocument();
    });

    it('does not show a context label for a completed row that is a nested child (depth > 0)', async () => {
      // Use the inbox view with a parent+child. The child renders at depth=1.
      // In the inbox view, isCompleted=false so isContextRow=false for all rows → no label.
      // This is the same as the "does not show parent label in the inbox view" test,
      // but specifically verifies depth > 0 doesn't leak the label.
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      // Neither the parent nor the child should show 'Inbox'
      expect(screen.queryByText('Inbox')).not.toBeInTheDocument();
    });

    it('does not show a context label for a completed nested child (depth=1)', async () => {
      // Both parent and child are completed. In the completed view buildTree nests the child
      // under the parent. When expanded, the child renders at depth=1 with isCompleted=true.
      // isContextRow = isCompleted && depth === 0 = true && false = false.
      // The mutation 'depth === 0 → true' would make isContextRow=true for the child,
      // causing it to show a spurious context label. This test catches that regression.
      const user = userEvent.setup();
      const parentCompleted: Item = {
        ...BASE_ITEM,
        id: 'pc-1',
        title: 'Completed parent',
        status: 'completed',
        folder_id: null,
      };
      const childCompleted: Item = {
        ...BASE_ITEM,
        id: 'pc-2',
        title: 'Completed child',
        parent_id: 'pc-1',
        status: 'completed',
        created_at: '2025-01-01T11:00:00Z',
      };
      renderTasks([parentCompleted, childCompleted], COMPLETED);

      // Expand the parent to show the nested child
      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      // Child is visible at depth=1
      expect(screen.getByText('Completed child')).toBeInTheDocument();

      // With mutation `depth === 0 → true`, the child (depth=1, isCompleted=true) would
      // compute isContextRow=true and show a context label. Its ancestorTitles includes
      // 'Completed parent', so the context label would be 'Completed parent' — which
      // ALSO appears as the parent row's title. Exactly one occurrence = no spurious label.
      expect(screen.getAllByText('Completed parent')).toHaveLength(1);
    });

    it('shows the ancestor breadcrumb under a root completed row that has an active parent', () => {
      // Parent is active (inbox view doesn't care); the completed item is the leaf.
      // Render in completed view with parent active + child completed.
      // The child appears as a root completed row (depth=0) → shows 'Parent' as ancestor.
      const parentActive: Item = { ...BASE_ITEM, id: 'p-active', title: 'Parent task' };
      const childCompleted: Item = {
        ...BASE_ITEM,
        id: 'c-done',
        title: 'Child done',
        parent_id: 'p-active',
        status: 'completed',
      };
      renderTasks([parentActive, childCompleted], COMPLETED);
      // Child is depth=0 in completed view, and has an ancestor → shows ancestor breadcrumb
      expect(screen.getByText('Parent task')).toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // Depth / indentation
  // ---------------------------------------------------------------------------

  describe('indentation by depth', () => {
    it('root task (depth=0) has paddingLeft of 0.75rem', () => {
      renderTasks([BASE_ITEM]);
      // The li > div has the style
      const taskTitle = screen.getByText('Write tests');
      // Walk up to the styled row div
      const rowDiv = taskTitle.closest('div[style]');
      expect(rowDiv).not.toBeNull();
      expect(rowDiv).toHaveStyle({ paddingLeft: '0.75rem' });
    });

    it('nested child (depth=1) has a larger paddingLeft than the root', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      const parentTitle = screen.getByText('Write tests');
      const childTitle = screen.getByText('Write unit tests');

      const parentRow = parentTitle.closest('div[style]');
      const childRow = childTitle.closest('div[style]');

      expect(parentRow).not.toBeNull();
      expect(childRow).not.toBeNull();

      // Child (depth=1): 1*1.25+0.75 = 2rem; Parent (depth=0): 0.75rem
      expect(parentRow).toHaveStyle({ paddingLeft: '0.75rem' });
      expect(childRow).toHaveStyle({ paddingLeft: '2rem' });
    });

    it('grandchild (depth=2) has an even larger paddingLeft', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM, GRANDCHILD_ITEM]);

      // Expand parent
      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      // Expand child (now visible)
      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      const grandchildTitle = screen.getByText('Write edge case tests');
      const grandchildRow = grandchildTitle.closest('div[style]');
      // depth=2: 2*1.25+0.75 = 3.25rem
      expect(grandchildRow).toHaveStyle({ paddingLeft: '3.25rem' });
    });
  });

  // ---------------------------------------------------------------------------
  // draftDueDate / draftNotes initial value from node
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // 'Edit due date' vs 'Set due date' label in dropdown
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Add subtask — shows/hides subtask capture box and sets isExpanded
  // ---------------------------------------------------------------------------

  describe('add subtask button', () => {
    it('shows the capture box when "Add subtask" is clicked', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));

      // The CaptureBox renders a textbox for capture
      expect(screen.getByRole('textbox')).toBeInTheDocument();
    });

    it('shows the subtasks list (isExpanded=true) when "Add subtask" is clicked', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      // Initially collapsed — subtask list not in accessibility tree
      expect(screen.queryByRole('list', { name: 'Subtasks' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /add subtask/i }));

      // Subtask list is now in the accessibility tree (expanded + aria-hidden removed)
      expect(screen.getByRole('list', { name: 'Subtasks' })).toBeInTheDocument();
    });

    it('hides the capture box when "Add subtask" is clicked twice (toggle off)', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));
      expect(screen.getByRole('textbox')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /add subtask/i }));
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // Add subtask from the ⋯ menu (mobile) — on mobile the inline "+" is hidden and its
  // affordance collapses into the dot menu's leading "Add subtask" item (ALF-118). The item
  // is touch-only (desktop keeps the visible "+", so the menu never doubles up), task-rows
  // only, and opens the same inline capture box the "+" does.
  // ---------------------------------------------------------------------------

  describe('add subtask from the ⋯ menu (mobile)', () => {
    it('opens the capture box and expands the subtree from the menu "Add subtask" item', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      // Collapsed to start — the subtree isn't in the accessibility tree yet.
      expect(screen.queryByRole('list', { name: 'Subtasks' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await activateMenuItem(user, /^add subtask$/i);

      // Same result as the "+" button: the inline capture box opens and the subtree expands
      // so the field is visible inside it.
      expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();
      expect(screen.getByRole('list', { name: 'Subtasks' })).toBeInTheDocument();
    });

    it('renders the menu "Add subtask" item as touch-only', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      // Desktop keeps the visible "+", so this menu entry is hidden there to avoid doubling up.
      expect(screen.getByRole('menuitem', { name: 'Add subtask' })).toHaveClass(
        'hidden',
        'touch:flex',
      );
    });
  });

  // ---------------------------------------------------------------------------
  // Add-subtask field entry/exit animation (ALF-66) — the field grows in with a
  // fade when opened and shrinks back out, staying mounted through its exit so the
  // collapse can play, then unmounting on the animation's end.
  // ---------------------------------------------------------------------------

  describe('add subtask field animation', () => {
    it('grows the field in with a height-grow + fade when opened', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));

      const reveal = screen.getByTestId('animated-height-reveal');
      // The field's wrapper plays the expand (not collapse) keyframe and contains the input.
      expect(reveal).toHaveClass('animate-expand-y');
      expect(reveal).not.toHaveClass('animate-collapse-y');
      expect(within(reveal).getByPlaceholderText(/add subtask/i)).toBeInTheDocument();
    });

    it('plays the collapse keyframe and stays mounted while it shrinks out on dismiss', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));
      // Toggle off — the field is now closing, but still mounted so the exit can animate.
      await user.click(screen.getByRole('button', { name: /add subtask/i }));

      const reveal = screen.getByTestId('animated-height-reveal');
      expect(reveal).toHaveClass('animate-collapse-y');
      expect(reveal).not.toHaveClass('animate-expand-y');
      // The input is still in the DOM mid-exit (queryable by placeholder, not by role — the
      // closing region is aria-hidden).
      expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();

      // Once the collapse animation ends, the field unmounts.
      act(() => {
        fireEvent.animationEnd(reveal);
      });
      expect(screen.queryByPlaceholderText(/add subtask/i)).not.toBeInTheDocument();
    });

    it('unmounts the field immediately on dismiss under reduced motion (no animation to wait on)', async () => {
      mockReducedMotion(true);
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));
      expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();

      // No animationEnd is fired, yet the field is gone right away.
      await user.click(screen.getByRole('button', { name: /add subtask/i }));
      expect(screen.queryByPlaceholderText(/add subtask/i)).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // Single active inline input across rows
  //
  // Only ONE inline input may be open across all task rows: the title-edit text box
  // and the add-subtask entry box are mutually exclusive. Opening either closes
  // whatever another row had open, and an in-progress title edit is abandoned (never
  // saved) when another input takes over. (The Inbox hero capture box is exempt — it's
  // not rendered by TaskList, so these tests exercise only the row-level inputs.)
  // ---------------------------------------------------------------------------

  describe('single active inline input across rows', () => {
    it("closes one row's subtask entry box when another row opens its own", async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, SECOND_ITEM]);

      const [firstAdd, secondAdd] = screen.getAllByRole('button', { name: /add subtask/i });
      if (!firstAdd || !secondAdd) throw new Error('expected two add-subtask buttons');

      await user.click(firstAdd);
      expect(screen.getAllByPlaceholderText(/add subtask/i)).toHaveLength(1);

      await user.click(secondAdd);

      // Exactly one ACTIVE subtask entry box remains, and it belongs to the second row. The first
      // row's box is animating out (ALF-66) — still mounted but aria-hidden — so query by role,
      // which excludes the closing region, to assert it's no longer the active input.
      expect(screen.getAllByRole('textbox')).toHaveLength(1);
      expect(within(rowFor('Write tests')).queryByRole('textbox')).not.toBeInTheDocument();
      expect(within(rowFor('Second task')).getByRole('textbox')).toBeInTheDocument();
    });

    it('abandons an in-progress title edit without saving when another title is double-clicked', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, SECOND_ITEM]);

      // Start editing the first item's title and type an unsaved change.
      await user.dblClick(screen.getByText('Write tests'));
      const firstInput = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(firstInput);
      await user.type(firstInput, 'Changed text');

      // Double-click the second item's title — the first edit is abandoned.
      await user.dblClick(screen.getByText('Second task'));

      const [activeInput, ...rest] = screen.getAllByRole('textbox', { name: /edit title/i });
      expect(rest).toHaveLength(0);
      expect(activeInput).toHaveValue('Second task');
      // The first row reverted to its original title; the typed change never persisted.
      expect(screen.getByText('Write tests')).toBeInTheDocument();
      expect(screen.queryByText('Changed text')).not.toBeInTheDocument();
      expect(mockUpdateItem).not.toHaveBeenCalled();
    });

    it('shows the current title (not the abandoned draft) when the edit is re-opened later', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, SECOND_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      const firstInput = screen.getByRole('textbox', { name: /edit title/i });
      await user.clear(firstInput);
      await user.type(firstInput, 'Abandoned draft');

      // Take over with the second item, then come back to the first.
      await user.dblClick(screen.getByText('Second task'));
      await user.dblClick(screen.getByText('Write tests'));

      expect(screen.getByRole('textbox', { name: /edit title/i })).toHaveValue('Write tests');
    });

    it('closes an open title edit when an add-subtask box opens (cross-input exclusion)', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, SECOND_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));
      expect(screen.getByRole('textbox', { name: /edit title/i })).toBeInTheDocument();

      const [, secondAdd] = screen.getAllByRole('button', { name: /add subtask/i });
      if (!secondAdd) throw new Error('expected a second add-subtask button');
      await user.click(secondAdd);

      // The title edit is gone; the subtask entry box is the sole open input.
      expect(screen.queryByRole('textbox', { name: /edit title/i })).not.toBeInTheDocument();
      expect(screen.getAllByPlaceholderText(/add subtask/i)).toHaveLength(1);
    });
  });

  // ---------------------------------------------------------------------------
  // isExpanded default (false) — children hidden until toggled
  // ---------------------------------------------------------------------------

  describe('initial collapsed state', () => {
    it('does not show children before the expand button is clicked', () => {
      renderTasks([BASE_ITEM, CHILD_ITEM]);
      // The subtask list is aria-hidden when collapsed; queryByRole respects that.
      expect(screen.queryByRole('list', { name: 'Subtasks' })).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // Due date save/cancel in meta panel
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Notes meta panel editing
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Cascade modal — isPending=false ensures modal is functional
  // ---------------------------------------------------------------------------

  describe('cascade modal', () => {
    it('confirms cascade completion, closes the modal, and completes after the animation', async () => {
      mockCompleteTask.mockResolvedValue({ completed: [], spawned: null });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      await user.click(screen.getByRole('button', { name: /mark "Write tests" complete/i }));
      await screen.findByText(/complete with subtasks/i);

      // Confirm button should be enabled (isPending=false, so not disabled)
      const confirmBtn = screen.getByRole('button', { name: /complete all/i });
      expect(confirmBtn).not.toBeDisabled();

      await user.click(confirmBtn);

      // The modal closes and the subtree animates out; completion fires when it ends.
      await waitFor(() => {
        expect(screen.queryByText(/complete with subtasks/i)).not.toBeInTheDocument();
      });
      expect(mockCompleteTask).not.toHaveBeenCalled();

      endCollapse('Write tests');

      await waitFor(() => {
        expect(mockCompleteTask).toHaveBeenCalledWith('item-1');
      });
    });
  });

  // ---------------------------------------------------------------------------
  // contextLabel — 'Unknown' fallback when folder_id set but folder not found
  // ---------------------------------------------------------------------------

  describe('context label Unknown fallback', () => {
    it('shows "Unknown" when the completed task has a folder_id but the folder is not in the list', () => {
      const itemWithMissingFolder: Item = {
        ...BASE_ITEM,
        status: 'completed',
        folder_id: 'folder-nonexistent',
        dispatched_at: DISPATCHED_AT,
      };
      renderTasks([itemWithMissingFolder], COMPLETED);
      expect(screen.getByText('Unknown')).toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // "Set a due date…" placeholder in meta panel when no due date
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // draftDueDate / draftNotes initial value when node fields are null
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // contextLabel !== null guard — context label container absent when null
  // ---------------------------------------------------------------------------

  describe('context label structural absence', () => {
    it('does not render the context label container when contextLabel is null (inbox view)', () => {
      renderTasks([BASE_ITEM]);
      // The context label span has class text-muted-foreground/50 — only shows when contextLabel !== null.
      // With mutation `contextLabel !== null → true`, this span renders empty for inbox items.
      // We detect it by asserting the ListCheck icon (inside the span) is absent.
      // In the inbox view there is no context label, so that <span> should not exist.
      const titleContainer = screen.getByText('Write tests').closest('div');
      if (!titleContainer) throw new Error('title container not found');
      // The context label span (if present) would have siblings inside the title flex container.
      // Only one child span (the title span) should be present.
      const spans = titleContainer.querySelectorAll(':scope > span');
      expect(spans).toHaveLength(1); // only the title span, no context label span
    });
  });

  // ---------------------------------------------------------------------------
  // folders.find — correct folder matched (not just the first one)
  // ---------------------------------------------------------------------------

  describe('folder name in context label', () => {
    it('shows the correct folder name when multiple folders exist', () => {
      const folderA: Folder = {
        description: null,
        id: 'folder-a',
        name: 'Alpha',
        created_at: '2025-01-01T00:00:00Z',
        sort_order: 2,
      };
      const folderB: Folder = {
        description: null,
        id: 'folder-b',
        name: 'Beta',
        created_at: '2025-01-01T01:00:00Z',
        sort_order: 3,
      };
      const itemInB: Item = {
        ...BASE_ITEM,
        status: 'completed',
        folder_id: 'folder-b',
        dispatched_at: DISPATCHED_AT,
      };
      renderTasks([itemInB], { ...COMPLETED, folders: [folderA, folderB] });
      // Should show 'Beta', NOT 'Alpha' (Alpha is first in the list)
      expect(screen.getByText('Beta')).toBeInTheDocument();
      expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // metaIndentLeft — meta panel marginLeft matches depth
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // handleSaveDueDate — behavioral mutations
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // handleSaveNotes — behavioral mutations
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Meta panel label/input association (htmlFor / id template literals)
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Meta panel onBlur saves due date
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // View-mode clickable area: clicking due date / notes text enters edit mode
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Close button resets editing state
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // hasChildren || showAddSubtask condition for children section
  // ---------------------------------------------------------------------------

  describe('children section visibility', () => {
    it('does not show the subtasks list when not expanded even with children', () => {
      renderTasks([BASE_ITEM, CHILD_ITEM]);
      // isExpanded=false → no children section regardless of hasChildren
      expect(screen.queryByRole('list', { name: /subtasks/i })).not.toBeInTheDocument();
    });

    it('does not render the subtasks list when expanded but has no children and no add-subtask', async () => {
      // This tests hasChildren || addSubtaskRendered: when both are false, no <ul> should render
      // even if isExpanded=true. To get isExpanded=true without hasChildren, we need
      // to expand (but BASE_ITEM has no children, so expand button is hidden/disabled).
      // We use the "Add subtask" toggle which sets isExpanded=true AND showAddSubtask=true.
      // Then we toggle it off: showAddSubtask=false, isExpanded=true, hasChildren=false.
      // With mutation `hasChildren || addSubtaskRendered → true`, the ul would still show.
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));
      // isExpanded=true, showAddSubtask=true → subtasks list visible
      expect(screen.getByRole('list', { name: /subtasks/i })).toBeInTheDocument();

      // Toggle off — the field animates out (ALF-66), so the container lingers until the
      // collapse animation ends. Drive that to completion, then the list unmounts.
      await user.click(screen.getByRole('button', { name: /add subtask/i }));
      act(() => {
        fireEvent.animationEnd(screen.getByTestId('animated-height-reveal'));
      });
      // isExpanded=true, showAddSubtask=false, hasChildren=false → no subtasks list
      expect(screen.queryByRole('list', { name: /subtasks/i })).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // CaptureBox li indentation (paddingLeft for the add-subtask row)
  // ---------------------------------------------------------------------------

  describe('add subtask capture box indentation', () => {
    it('capture box li has paddingLeft matching depth+1 formula', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));

      // The li wrapping CaptureBox should have the computed paddingLeft
      // depth=0 → (0+1)*1.25+2.5 = 3.75rem
      const captureBox = document.querySelector('input[placeholder]');
      if (!captureBox) throw new Error('capture box input not found');
      const li = captureBox.closest('li');
      if (!li) throw new Error('li not found');
      expect(li).toHaveStyle({ paddingLeft: '3.75rem' });
    });

    it('capture box li has larger paddingLeft for a nested task (depth=1)', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      // Expand the parent
      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      // Click "Add subtask" on the child row
      const childTitle = screen.getByText('Write unit tests');
      const childRow = childTitle.closest('li');
      if (!childRow) throw new Error('child row not found');
      const childAddBtn = within(childRow).getByRole('button', { name: /add subtask/i });
      await user.click(childAddBtn);

      // depth=1 → (1+1)*1.25+2.5 = 5rem
      const subtasksList = screen.getAllByRole('list', { name: /subtasks/i });
      // Find the nested subtasks list (second one — the child's)
      const childSubtasksList = subtasksList.at(-1);
      if (!childSubtasksList) throw new Error('child subtasks list not found');
      const captureLi = childSubtasksList.querySelector('li');
      if (!captureLi) throw new Error('capture li not found');
      expect(captureLi).toHaveStyle({ paddingLeft: '5rem' });
    });
  });

  // ---------------------------------------------------------------------------
  // onCapture callback — hides capture box after a task is captured
  // ---------------------------------------------------------------------------

  describe('onCapture callback', () => {
    it('keeps the capture box open after Enter so multiple subtasks can be added', async () => {
      // After a successful subtask submission the box must stay open,
      // letting the user type the next subtask without re-clicking "Add subtask".
      const mockCreateItem = jest.mocked(apiClient.createItem);
      mockCreateItem
        .mockResolvedValueOnce({ ...BASE_ITEM, id: 'new-item-1', title: 'First subtask' })
        .mockResolvedValueOnce({ ...BASE_ITEM, id: 'new-item-2', title: 'Second subtask' });

      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));

      const captureInput = document.querySelector('input[placeholder]');
      if (!captureInput) throw new Error('capture input not found');

      // Add first subtask — box should remain open.
      await user.type(captureInput, 'First subtask');
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockCreateItem).toHaveBeenCalledTimes(1);
      });
      expect(document.querySelector('input[placeholder]')).toBeInTheDocument();

      // Add second subtask without re-opening the box.
      await user.type(captureInput, 'Second subtask');
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockCreateItem).toHaveBeenCalledTimes(2);
      });
      expect(document.querySelector('input[placeholder]')).toBeInTheDocument();
    });

    it('hides the capture box when Escape is pressed', async () => {
      // Escape (onDismiss) must close the capture box.
      // With mutation setShowAddSubtask(false) → noop, the box would stay visible.
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /add subtask/i }));

      const captureInput = document.querySelector('input[placeholder]');
      if (!captureInput) throw new Error('capture input not found');
      expect(captureInput).toBeInTheDocument();

      // Focus the input before pressing Escape (autoFocus is intentionally omitted).
      await user.click(captureInput);
      await user.keyboard('[Escape]');

      // Escape dismisses, then the field animates out (ALF-66) and unmounts on collapse end.
      act(() => {
        fireEvent.animationEnd(screen.getByTestId('animated-height-reveal'));
      });
      expect(document.querySelector('input[placeholder]')).not.toBeInTheDocument();
    });
  });

  // ===========================================================================
  // Async-handler mutation kills — drive the real interaction AND flush the
  // handler's async work inside the test (await act / waitFor) so the mutated
  // statement executes within the test window and its coverage is attributed.
  // ===========================================================================

  describe('completion state derived from node.status', () => {
    // The checkbox affordance follows the node's own status, not the view: an active node
    // offers "complete", a completed node offers "active" — even without isCompletedView.
    it('renders the "complete" affordance for an active node', () => {
      const [node] = buildTree([BASE_ITEM]);
      if (!node) throw new Error('node not built');
      renderWithProviders(<TaskRow node={node} />, { tasks: [BASE_ITEM] });

      expect(
        screen.getByRole('button', { name: /mark "Write tests" complete/i }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /mark "Write tests" active/i }),
      ).not.toBeInTheDocument();
    });

    it('renders the "active" affordance for a completed node even without isCompletedView', () => {
      const [node] = buildTree([COMPLETED_ITEM]);
      if (!node) throw new Error('node not built');
      renderWithProviders(<TaskRow node={node} />, { tasks: [COMPLETED_ITEM] });

      expect(
        screen.getByRole('button', { name: /mark "Write tests" active/i }),
      ).toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // "Show completed" — completed children tucked under an active parent
  // ---------------------------------------------------------------------------

  describe('show completed children', () => {
    const COMPLETED_CHILD: Item = {
      ...CHILD_ITEM,
      status: 'completed',
      completed_at: '2025-01-02T00:00:00Z',
    };
    const COMPLETED_GRANDCHILD: Item = {
      ...GRANDCHILD_ITEM,
      status: 'completed',
      completed_at: '2025-01-02T00:00:00Z',
    };

    it('hides completed children behind a "Show completed (N)" toggle when expanded', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, COMPLETED_CHILD]);

      // Completed child is not revealed yet (its list is aria-hidden).
      expect(screen.queryByRole('list', { name: 'Completed subtasks' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      expect(screen.getByRole('button', { name: 'Show completed (1)' })).toBeInTheDocument();
      // Still hidden until the toggle is clicked.
      expect(screen.queryByRole('list', { name: 'Completed subtasks' })).not.toBeInTheDocument();
    });

    it('counts only DIRECT completed children in the toggle label', async () => {
      const user = userEvent.setup();
      // item-1 → completed child → completed grandchild: one DIRECT completed child of item-1.
      renderTasks([BASE_ITEM, COMPLETED_CHILD, COMPLETED_GRANDCHILD]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      expect(screen.getByRole('button', { name: 'Show completed (1)' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /show completed \(2\)/i }),
      ).not.toBeInTheDocument();
    });

    it('reveals the completed children and switches the toggle to "Hide completed"', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, COMPLETED_CHILD]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      await user.click(screen.getByRole('button', { name: 'Show completed (1)' }));

      expect(screen.getByRole('list', { name: 'Completed subtasks' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Hide completed' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /show completed/i })).not.toBeInTheDocument();
    });

    it('renders a revealed completed child checked (teal) with low-contrast title', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, COMPLETED_CHILD]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      await user.click(screen.getByRole('button', { name: 'Show completed (1)' }));

      const checkbox = screen.getByRole('button', { name: /mark "Write unit tests" active/i });
      expect(checkbox).toHaveClass('bg-accent-teal');
      expect(screen.getByText('Write unit tests')).toHaveClass('text-muted-foreground');
    });

    it('does not render a "Show completed" toggle when there are no completed children', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]); // both active

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      expect(screen.queryByRole('button', { name: /show completed/i })).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // Completed-descendants badge — counts ALL completed descendants
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Unchecking a completed child pops it back to active
  // ---------------------------------------------------------------------------

  describe('unchecking a completed child', () => {
    const COMPLETED_CHILD: Item = {
      ...CHILD_ITEM,
      status: 'completed',
      completed_at: '2025-01-02T00:00:00Z',
    };

    it('reactivates the child and removes the "Show completed" toggle', async () => {
      mockUpdateItem.mockResolvedValue({
        ...COMPLETED_CHILD,
        status: 'active',
        completed_at: null,
      });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, COMPLETED_CHILD]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      await user.click(screen.getByRole('button', { name: 'Show completed (1)' }));

      await user.click(screen.getByRole('button', { name: /mark "Write unit tests" active/i }));

      // The child pops to the active list (offers "complete" again); no completed children
      // remain, so the toggle is gone.
      expect(
        await screen.findByRole('button', { name: /mark "Write unit tests" complete/i }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /show completed/i })).not.toBeInTheDocument();
    });

    it('reactivates a completed parent when its completed child is unchecked', async () => {
      // Root(active) → Parent(completed) → Child(completed). Unchecking Child must also
      // reactivate Parent (a completed parent can't keep an active child).
      mockUpdateItem.mockImplementation((id: string) =>
        Promise.resolve({
          ...BASE_ITEM,
          id,
          title: id === 'p' ? 'Parent' : 'Child',
          status: 'active',
          completed_at: null,
        }),
      );
      const root: Item = { ...BASE_ITEM, id: 'r', title: 'Root' };
      const parent: Item = {
        ...BASE_ITEM,
        id: 'p',
        title: 'Parent',
        parent_id: 'r',
        status: 'completed',
        completed_at: '2025-01-02T00:00:00Z',
        created_at: '2025-01-01T11:00:00Z',
      };
      const child: Item = {
        ...BASE_ITEM,
        id: 'c',
        title: 'Child',
        parent_id: 'p',
        status: 'completed',
        completed_at: '2025-01-02T00:00:00Z',
        created_at: '2025-01-01T12:00:00Z',
      };
      const user = userEvent.setup();
      renderTasks([root, parent, child]);

      // Reveal Parent under Root.
      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      await user.click(screen.getByRole('button', { name: 'Show completed (1)' }));

      // Reveal Child under Parent (Parent's own expand + show-completed).
      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      await user.click(screen.getByRole('button', { name: 'Show completed (1)' }));

      // Uncheck Child.
      await user.click(screen.getByRole('button', { name: 'Mark "Child" active' }));

      // Parent is reactivated → it now offers the "complete" affordance.
      expect(
        await screen.findByRole('button', { name: 'Mark "Parent" complete' }),
      ).toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // Completing an active child tucks it into the completed section
  // ---------------------------------------------------------------------------

  describe('completing an active child', () => {
    it('moves a completed leaf child into the "Show completed" section', async () => {
      mockCompleteTask.mockResolvedValue({
        completed: [{ ...CHILD_ITEM, status: 'completed' }],
        spawned: null,
      });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      // Child starts active in the subtask list.
      await user.click(screen.getByRole('button', { name: /mark "Write unit tests" complete/i }));
      // Completion commits when the row's collapse exit ends (jsdom: fire it by hand).
      endCollapse('Write unit tests');

      // It is now hidden behind the "Show completed (1)" toggle.
      expect(await screen.findByRole('button', { name: 'Show completed (1)' })).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /mark "Write unit tests" complete/i }),
      ).not.toBeInTheDocument();
    });
  });

  describe('title input autofocus (ConditionalExpression / OptionalChaining)', () => {
    // Mutation: `if (isEditingTitle)` → `if (false)` never focuses; the input must
    // receive focus when title editing begins.
    it('focuses the title input when entering edit mode', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.dblClick(screen.getByText('Write tests'));

      const input = await screen.findByRole('textbox', { name: /edit title/i });
      await waitFor(() => {
        expect(input).toHaveFocus();
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Classification & type-gating
//
// Capture creates `unclassified` items; `Classify as Task` unlocks the task-only
// affordances (checkbox, subtasks); `Classify as Code` shows the ALF-224 `code` icon in the
// checkbox slot but still no task affordances. Row badges are gone entirely (ALF-224): the
// type reads from an icon instead — the `code` glyph filling a code row's empty checkbox slot,
// or (in select mode, where every row already has a tick box) small `code` / `square-check-big`
// icons beside it.
// ---------------------------------------------------------------------------

const UNCLASSIFIED_ITEM: Item = { ...BASE_ITEM, item_type: 'unclassified' };
const CODE_ITEM: Item = { ...BASE_ITEM, item_type: 'code' };

describe('TaskRow — classification & type-gating', () => {
  describe('type glyph', () => {
    it('shows no badge and no type icon on an unclassified row', () => {
      renderTasks([UNCLASSIFIED_ITEM]);

      expect(screen.queryByText('Task')).not.toBeInTheDocument();
      expect(screen.queryByText('Code')).not.toBeInTheDocument();
      expect(screen.queryByText('Unclassified')).not.toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Task' })).not.toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Code' })).not.toBeInTheDocument();
    });

    // ALF-224 removed the row badge in select mode too — an unclassified row still has nothing
    // to name itself with there: no icon is defined for it, same as outside select mode.
    it('shows no icon on an unclassified row in select mode', async () => {
      const user = userEvent.setup();
      renderSelectableInbox([UNCLASSIFIED_ITEM]);

      await user.click(screen.getByRole('button', { name: 'Select' }));

      expect(screen.queryByText('Unclassified')).not.toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Task' })).not.toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Code' })).not.toBeInTheDocument();
    });

    // ALF-224 — select mode shows no badges at all now; since every row already carries a
    // selection tick box, the type reads instead from a small icon beside it.
    it('shows the code and task icons beside the tick box in select mode, not badges', async () => {
      const user = userEvent.setup();
      renderSelectableInbox([BASE_ITEM, { ...CODE_ITEM, id: 'item-code', title: 'Ship it' }]);

      await user.click(screen.getByRole('button', { name: 'Select' }));

      expect(screen.getByRole('img', { name: 'Task' })).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Code' })).toBeInTheDocument();
      expect(screen.queryByText('Task')).not.toBeInTheDocument();
      expect(screen.queryByText('Code')).not.toBeInTheDocument();
    });

    // Ending select mode swaps back to the ordinary row (its own checkbox-slot icon, no tick
    // box) rather than dropping the type cue outright — a code row keeps naming itself either way.
    it('swaps the select-mode tick box for the ordinary row when select mode ends', async () => {
      const user = userEvent.setup();
      renderSelectableInbox([CODE_ITEM]);

      await user.click(screen.getByRole('button', { name: 'Select' }));
      expect(screen.getByRole('button', { name: 'Select "Write tests"' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Done' }));

      expect(
        screen.queryByRole('button', { name: 'Select "Write tests"' }),
      ).not.toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Code' })).toBeInTheDocument();
    });

    // The icon rides inside the row's single <button> like every other select-mode chip: a
    // nested control there would be invalid HTML, so it stays an inert span.
    it('renders the select-mode icon inert, inside the row button', async () => {
      const user = userEvent.setup();
      renderSelectableInbox([CODE_ITEM]);

      await user.click(screen.getByRole('button', { name: 'Select' }));

      const glyph = screen.getByRole('img', { name: 'Code' });
      expect(glyph.tagName).toBe('SPAN');
      expect(glyph.closest('button')).toHaveAttribute('aria-pressed');
    });

    // ALF-224 removed the row badge everywhere: an undispatched Inbox root task shows neither a
    // badge nor an icon — it already has its own real completion checkbox.
    it('shows no "Task" badge or icon on an undispatched Inbox root task', () => {
      renderTasks([BASE_ITEM]);

      expect(screen.queryByText('Task')).not.toBeInTheDocument();
      expect(screen.queryByRole('img', { name: 'Task' })).not.toBeInTheDocument();
    });

    it('shows the "Code" icon in the checkbox slot on a code row, not a badge', () => {
      renderTasks([CODE_ITEM]);

      expect(screen.getByRole('img', { name: 'Code' })).toBeInTheDocument();
      expect(screen.queryByText('Code')).not.toBeInTheDocument();
    });

    it('shows no "Task" badge or icon on a subtask row', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      const subtaskRow = screen.getByText('Write unit tests').closest('li');
      expect(subtaskRow).not.toBeNull();
      expect(within(subtaskRow as HTMLElement).queryByText('Task')).not.toBeInTheDocument();
      expect(
        within(subtaskRow as HTMLElement).queryByRole('img', { name: 'Task' }),
      ).not.toBeInTheDocument();
    });

    it('shows no "Task" badge for a task filed in a folder', () => {
      renderTasks([{ ...BASE_ITEM, folder_id: 'folder-1', dispatched_at: DISPATCHED_AT }], {
        folders: [FOLDER],
        scope: { type: 'folder', folderId: 'folder-1' },
      });

      expect(screen.queryByText('Task')).not.toBeInTheDocument();
    });

    it('still shows the "Code" icon on a code subtask', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, item_type: 'code' }]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      const subtaskRow = screen.getByText('Write unit tests').closest('li');
      expect(subtaskRow).not.toBeNull();
      expect(
        within(subtaskRow as HTMLElement).getByRole('img', { name: 'Code' }),
      ).toBeInTheDocument();
    });

    it('still shows the "Code" icon for a code item filed in a folder', () => {
      renderTasks([{ ...CODE_ITEM, folder_id: 'folder-1', dispatched_at: DISPATCHED_AT }], {
        folders: [FOLDER],
        scope: { type: 'folder', folderId: 'folder-1' },
      });

      expect(screen.getByRole('img', { name: 'Code' })).toBeInTheDocument();
    });
  });

  describe('the Classify as… submenu', () => {
    it('offers Classify as… on an unclassified row', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Classify as…' })).toBeInTheDocument();
    });

    // ALF-253: reclassifying a mis-triaged row (e.g. the LLM classifier guessed wrong) is an
    // ordinary Inbox correction, not a one-way door — Classify as… stays offered alongside the
    // row's per-type label group once it has a type, as long as the row is still in the Inbox.
    it.each([
      ['task', BASE_ITEM],
      ['code', CODE_ITEM],
    ])(
      'still offers Classify as… once the row is typed, in the Inbox (%s)',
      async (_type, item) => {
        const user = userEvent.setup();
        renderTasks([item]);

        await user.click(screen.getByRole('button', { name: /more actions/i }));
        await screen.findByRole('menu');

        expect(screen.getByRole('menuitem', { name: 'Classify as…' })).toBeInTheDocument();
      },
    );

    // Once a row has left the Inbox its type is settled along with everything else about it
    // (ALF-253): only mis-triage still inside the Inbox is fixable this way.
    it('offers no Classify as… on a task that has already been dispatched to a folder', async () => {
      const user = userEvent.setup();
      renderTasks([FILED_ITEM], ARCHIVE_VIEW);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
    });

    it('offers no Classify as… — and no shape hint — on a row with subtasks', async () => {
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, item_type: 'unclassified' }, CHILD_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
      // The entry is absent, not disabled — so the old "why is this greyed out?" hint is gone.
      expect(screen.queryByText(/can change type/i)).not.toBeInTheDocument();
    });

    it('offers no Classify as… on a subtask row', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, { ...CHILD_ITEM, item_type: 'unclassified' }]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
      const subtaskRow = screen.getByText('Write unit tests').closest('li');
      expect(subtaskRow).not.toBeNull();
      await user.click(
        within(subtaskRow as HTMLElement).getByRole('button', { name: /more actions/i }),
      );
      await screen.findByRole('menu');

      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
      expect(screen.queryByText(/can change type/i)).not.toBeInTheDocument();
    });

    it('offers no Classify as… while the row is still saving (a temp id)', async () => {
      // A PATCH keyed by a temp id 400s and rolls back; the entries wait out the reconcile.
      const user = userEvent.setup();
      renderTasks([{ ...UNCLASSIFIED_ITEM, id: tempId() }]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
    });

    it('classifies as Task (item_type → task) and reveals the task affordances', async () => {
      mockUpdateItem.mockResolvedValue({ ...UNCLASSIFIED_ITEM, item_type: 'task' });
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      // Drive the Radix submenu by keyboard (synthetic clicks race the safe-triangle):
      // hover the subtrigger, ArrowRight opens it (focusing "Task"), Enter selects.
      await user.hover(screen.getByRole('menuitem', { name: 'Classify as…' }));
      await user.keyboard('[ArrowRight]');
      await screen.findByRole('menuitem', { name: 'Task' });
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { item_type: 'task' });
      });
      // Optimistic flip: the completion checkbox now shows (a task carries no row pill).
      expect(
        screen.getByRole('button', { name: 'Mark "Write tests" complete' }),
      ).toBeInTheDocument();
    });

    it('classifies as Code (item_type → code) showing the Code icon but no checkbox', async () => {
      mockUpdateItem.mockResolvedValue({ ...UNCLASSIFIED_ITEM, item_type: 'code' });
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await user.hover(screen.getByRole('menuitem', { name: 'Classify as…' }));
      await user.keyboard('[ArrowRight]');
      await screen.findByRole('menuitem', { name: 'Code' });
      // ArrowDown from "Task" to "Code", then select.
      await user.keyboard('[ArrowDown][Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { item_type: 'code' });
      });
      expect(screen.getByRole('img', { name: 'Code' })).toBeInTheDocument();
      // Still no task affordance after classifying as code.
      expect(
        screen.queryByRole('button', { name: /mark "Write tests" complete/i }),
      ).not.toBeInTheDocument();
    });

    it('rolls the item_type back if the classify request fails', async () => {
      mockUpdateItem.mockRejectedValue(new Error('network'));
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await user.hover(screen.getByRole('menuitem', { name: 'Classify as…' }));
      await user.keyboard('[ArrowRight]');
      await screen.findByRole('menuitem', { name: 'Task' });
      await user.keyboard('[Enter]');

      // Optimistic badge appears, then the rollback removes it (back to unclassified).
      await waitFor(() => {
        expect(screen.queryByText('Task')).not.toBeInTheDocument();
      });
      expect(
        screen.queryByRole('button', { name: /mark "Write tests" complete/i }),
      ).not.toBeInTheDocument();
    });

    // ALF-253: reclassifying a task already carrying task-only fields drops exactly what the
    // new type forbids, in the SAME PATCH `classifyPatch` builds — the fix that restores the
    // ability described in the ticket (an LLM code-classification corrected back to a task, and
    // the reverse) without stranding data the new type can't hold.
    it('reclassifying a task as Code drops its due date and recurrence in one write', async () => {
      mockUpdateItem.mockResolvedValue({
        ...BASE_ITEM,
        item_type: 'code',
        due_date: null,
        recurrence: null,
      });
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2026-08-14', recurrence: 'FREQ=DAILY' }]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await user.hover(screen.getByRole('menuitem', { name: 'Classify as…' }));
      await user.keyboard('[ArrowRight]');
      await screen.findByRole('menuitem', { name: 'Task' });
      await user.keyboard('[ArrowDown]');
      await screen.findByRole('menuitem', { name: 'Code' });
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          item_type: 'code',
          due_date: null,
          due_time: null,
          recurrence: null,
        });
      });
      expect(screen.getByRole('img', { name: 'Code' })).toBeInTheDocument();
    });

    it('reclassifying a code row as Task drops its project and epic hints in one write', async () => {
      mockUpdateItem.mockResolvedValue({
        ...BASE_ITEM,
        item_type: 'task',
        intended_project_id: null,
        intended_epic_id: null,
      });
      const user = userEvent.setup();
      renderTasks([{ ...CODE_ITEM, intended_project_id: 'project-1', intended_epic_id: 'epic-1' }]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await user.hover(screen.getByRole('menuitem', { name: 'Classify as…' }));
      await user.keyboard('[ArrowRight]');
      await screen.findByRole('menuitem', { name: 'Task' });
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          item_type: 'task',
          intended_project_id: null,
          intended_epic_id: null,
        });
      });
      expect(
        screen.getByRole('button', { name: 'Mark "Write tests" complete' }),
      ).toBeInTheDocument();
    });

    it('reselecting the row’s current type is a no-op — no write at all', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      await user.hover(screen.getByRole('menuitem', { name: 'Classify as…' }));
      await user.keyboard('[ArrowRight]');
      await screen.findByRole('menuitem', { name: 'Task' });
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      });
      expect(mockUpdateItem).not.toHaveBeenCalled();
    });
  });

  describe('task-only affordances are gated', () => {
    it('an unclassified row exposes no completion checkbox', () => {
      renderTasks([UNCLASSIFIED_ITEM]);

      expect(
        screen.queryByRole('button', { name: /mark "Write tests" complete/i }),
      ).not.toBeInTheDocument();
    });

    it('a code row exposes no completion checkbox', () => {
      renderTasks([CODE_ITEM]);

      expect(
        screen.queryByRole('button', { name: /mark "Write tests" complete/i }),
      ).not.toBeInTheDocument();
    });

    it('a task row exposes the completion checkbox', () => {
      renderTasks([BASE_ITEM]);

      expect(
        screen.getByRole('button', { name: 'Mark "Write tests" complete' }),
      ).toBeInTheDocument();
    });

    it('an unclassified row reserves no checkbox space on mobile (spacer only at md+)', () => {
      renderTasks([UNCLASSIFIED_ITEM]);

      const spacer = rowFor('Write tests').querySelector('[data-testid="checkbox-spacer"]');
      // Mobile: the alignment spacer is dropped so the title shifts into the checkbox column.
      // md+: it reappears as a spacer, keeping titles aligned with checkboxed task rows.
      expect(spacer).toHaveClass('hidden', 'md:block');
    });

    // A code row has no bare spacer any more (ALF-224): the `code` icon fills the checkbox slot
    // at every width, since it carries real information rather than reserving blank space.
    it('a code row shows its type icon in the checkbox slot at every width', () => {
      renderTasks([CODE_ITEM]);

      expect(
        rowFor('Write tests').querySelector('[data-testid="checkbox-spacer"]'),
      ).not.toBeInTheDocument();
      const iconSlot = rowFor('Write tests').querySelector('[data-testid="type-glyph-slot"]');
      expect(iconSlot).not.toHaveClass('hidden');
      expect(within(rowFor('Write tests')).getByRole('img', { name: 'Code' })).toBeInTheDocument();
    });

    it('an unclassified row exposes no add-subtask affordance', () => {
      renderTasks([UNCLASSIFIED_ITEM]);

      expect(screen.queryByRole('button', { name: 'Add subtask' })).not.toBeInTheDocument();
    });

    it('a code ROOT exposes an "Add story" affordance (not "Add subtask") — ALF-129', () => {
      renderTasks([CODE_ITEM]);

      expect(screen.queryByRole('button', { name: 'Add subtask' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add story' })).toBeInTheDocument();
    });

    it('a task row exposes the add-subtask affordance', () => {
      renderTasks([BASE_ITEM]);

      expect(screen.getByRole('button', { name: 'Add subtask' })).toBeInTheDocument();
    });

    it('offers no ⋯-menu "Add subtask" item on an unclassified row', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      expect(screen.queryByRole('menuitem', { name: 'Add subtask' })).not.toBeInTheDocument();
    });

    it('offers the ⋯-menu "Add story" item on a code root (mobile affordance) — ALF-129', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      expect(screen.queryByRole('menuitem', { name: 'Add subtask' })).not.toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Add story' })).toBeInTheDocument();
    });

    it('offers the ⋯-menu "Add subtask" item on a task row (mobile affordance)', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);

      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      expect(screen.getByRole('menuitem', { name: 'Add subtask' })).toBeInTheDocument();
    });
  });

  // The mobile meta footer now stacks under the title inside the shared content column
  // (rowContentColClass) rather than via a per-row inline paddingLeft, so the badges align
  // under the title structurally. That layout is locked by the task-row.styles unit test
  // (the content column + footer classes) and the mobile-cards Storybook snapshot; there's no
  // computed indent left to assert here.

  // ---------------------------------------------------------------------------
  // ALF-185 — Dispatch: the one row-menu entry that sends an item where it belongs
  // ---------------------------------------------------------------------------

  describe('Dispatch — the row menu (ALF-185)', () => {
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
    /** A task already wearing its folder label — the shape Dispatch files. */
    const LABELLED_TASK: Item = { ...BASE_ITEM, folder_id: FOLDER.id };
    /** A code row wearing both hints — the shape Dispatch sends through the factory gate. */
    const LABELLED_CODE: Item = {
      ...BASE_ITEM,
      item_type: 'code',
      intended_project_id: 'p1',
      intended_epic_id: 'e1',
    };

    const STORY = {
      item_id: 'item-1',
      project_id: 'p1',
      epic_id: 'e1',
      ref_number: 42,
      ref: 'ALF-42',
      factory_state: 'needs_refinement' as const,
      lane: 'human' as const,
      spec_path: null,
      spec_sha: null,
      spec_markdown: null,
      refinement_pr_url: null,
      implementation_pr_url: null,
      blocked_reason: null,
      blocked_from: null,
      requires_refinement: true,
      created_at: '2025-01-02T00:00:00Z',
      done_at: null,
      updated_at: '2025-01-02T00:00:00Z',
      priority: 1,
      priority_rev: 0,
    };

    it('replaces the send/convert entries with a single Dispatch', async () => {
      // The three entries ALF-185 folded in are gone from every shape that used to carry one.
      const user = userEvent.setup();
      for (const item of [BASE_ITEM, CODE_ITEM, UNCLASSIFIED_ITEM]) {
        const view = renderTasks([item]);
        await openMenuFor(user, 'Write tests');
        expect(screen.getByRole('menuitem', { name: /^dispatch/i })).toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: /send to code module/i })).toBeNull();
        expect(screen.queryByRole('menuitem', { name: /convert to code/i })).toBeNull();
        view.unmount();
      }
    });

    it('sends the row off before the mutation removes it (ALF-182)', async () => {
      jest.useFakeTimers();
      try {
        mockUpdateItem.mockResolvedValue({ ...LABELLED_TASK, dispatched_at: DISPATCHED_AT });
        const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
        renderTasks([LABELLED_TASK], { folders: [FOLDER] });

        await openMenuFor(user, 'Write tests');
        await activateMenuItem(user, /^dispatch$/i);

        // Mid-exit: the row is still mounted, collapsing and sliding right on the capture
        // box's own send-off — and the PATCH that unmounts it has not gone yet.
        const collapse = collapseWrapperFor('Write tests');
        expect(collapse).toHaveClass('grid-rows-[0fr]');
        expect(collapse.firstElementChild).toHaveClass('animate-send-off');
        expect(mockUpdateItem).not.toHaveBeenCalled();

        await act(async () => {
          jest.advanceTimersByTime(DEPARTURE_MS);
          await Promise.resolve();
        });

        await waitFor(() => {
          expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { dispatched: true });
        });
      } finally {
        jest.useRealTimers();
      }
    });

    it('files a labelled task into its folder and links the toast to it', async () => {
      mockUpdateItem.mockResolvedValue({ ...LABELLED_TASK, dispatched_at: DISPATCHED_AT });
      const user = userEvent.setup();
      renderTasks([LABELLED_TASK], { folders: [FOLDER] });

      await openMenuFor(user, 'Write tests');
      await activateMenuItem(user, /^dispatch$/i);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { dispatched: true });
      });
      // The toast names the destination and jumps to it…
      expect(await screen.findByRole('link', { name: 'Dispatched to Work' })).toHaveAttribute(
        'href',
        '/folders/folder-1',
      );
      // …and the row has left the Inbox for that folder.
      await waitFor(() => {
        expect(screen.queryByText('Write tests')).not.toBeInTheDocument();
      });
    });

    it('dispatches a decomposed task with its whole subtree', async () => {
      // Residency travels with the subtree — one coherent write per row, as bulk Move does.
      mockUpdateItem.mockResolvedValue({ ...LABELLED_TASK, dispatched_at: DISPATCHED_AT });
      const user = userEvent.setup();
      renderTasks(
        [
          LABELLED_TASK,
          { ...CHILD_ITEM, folder_id: FOLDER.id },
          { ...GRANDCHILD_ITEM, folder_id: FOLDER.id },
        ],
        { folders: [FOLDER] },
      );

      await openMenuFor(user, 'Write tests');
      await activateMenuItem(user, /^dispatch$/i);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledTimes(3);
      });
      for (const id of ['item-1', 'item-2', 'item-3']) {
        expect(mockUpdateItem).toHaveBeenCalledWith(id, { dispatched: true });
      }
    });

    it('toasts without a link when the labelled folder is no longer around', async () => {
      // The label is a bare id: if the folder has gone the dispatch still stands, it just has
      // no name to announce or view to open.
      mockUpdateItem.mockResolvedValue({ ...LABELLED_TASK, dispatched_at: DISPATCHED_AT });
      const user = userEvent.setup();
      renderTasks([LABELLED_TASK], { folders: [] });

      await openMenuFor(user, 'Write tests');
      await activateMenuItem(user, /^dispatch$/i);

      expect(await screen.findByText('Dispatched')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /dispatched/i })).toBeNull();
    });

    it('leaves the row in the Inbox when the dispatch fails', async () => {
      mockUpdateItem.mockRejectedValue(new Error('Network error'));
      const user = userEvent.setup();
      renderTasks([LABELLED_TASK], { folders: [FOLDER] });

      await openMenuFor(user, 'Write tests');
      await activateMenuItem(user, /^dispatch$/i);

      // The store's own failure toast stands; no success toast, and the row rolls back.
      expect(await screen.findByText("1 of 1 couldn't be dispatched")).toBeInTheDocument();
      expect(screen.queryByText(/dispatched to/i)).toBeNull();
      expect(screen.getByText('Write tests')).toBeInTheDocument();
    });

    it('sends a fully-labelled code row through the factory with no dialog', async () => {
      mockEnterCodeModule.mockResolvedValue(STORY);
      const user = userEvent.setup();
      renderTasks([LABELLED_CODE], { projects: [PROJECT], epics: [EPIC] });

      await openMenuFor(user, 'Write tests');
      await activateMenuItem(user, /^dispatch$/i);

      // No gate opens — the labels already answered everything it would have asked.
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => {
        expect(mockEnterCodeModule).toHaveBeenCalledWith('item-1', 'p1', 'e1', true);
      });
      // The toast keeps the gate's own confirmation: the allocated ref, deep-linked.
      expect(await screen.findByRole('link', { name: 'Created ALF-42' })).toHaveAttribute(
        'href',
        '/code/p1?story=ALF-42',
      );
      await waitFor(() => {
        expect(screen.queryByText('Write tests')).not.toBeInTheDocument();
      });
    });

    describe('the disabled hints — what the row is still missing', () => {
      // The blocker IS the hint, in the same words the bulk bar's readiness line uses.
      it.each([
        ['an unclassified row', UNCLASSIFIED_ITEM, 'Not ready — needs a type'],
        ['a task with no folder', BASE_ITEM, 'Not ready — needs a folder'],
        ['a code row with no project', CODE_ITEM, 'Not ready — needs a project'],
        [
          'a code row with no epic',
          { ...CODE_ITEM, intended_project_id: 'p1' },
          'Not ready — needs an epic',
        ],
        [
          'a row still saving',
          { ...BASE_ITEM, id: 'temp-1', folder_id: FOLDER.id },
          'Not ready — still saving',
        ],
      ])('disables Dispatch on %s', async (_label, item, hint) => {
        const user = userEvent.setup();
        renderTasks([item], { folders: [FOLDER], projects: [PROJECT] });

        await openMenuFor(user, 'Write tests');
        const dispatchItem = screen.getByRole('menuitem', { name: /^dispatch$/i });
        expect(dispatchItem).toHaveAttribute('aria-disabled', 'true');
        expect(dispatchItem).toHaveAttribute('title', hint);
      });
    });

    describe('the visibility gate — Inbox rows only', () => {
      it('offers no Dispatch on a subtask (residency travels with its root)', async () => {
        const user = userEvent.setup();
        renderTasks([LABELLED_TASK, { ...CHILD_ITEM, folder_id: FOLDER.id }], {
          folders: [FOLDER],
        });

        await expandRow(user, 'Write tests');
        await openMenuFor(user, 'Write unit tests');
        expect(screen.queryByRole('menuitem', { name: /^dispatch/i })).toBeNull();
      });

      it('offers Move to… instead of Dispatch once the row has been filed', async () => {
        const user = userEvent.setup();
        renderTasks([FILED_ITEM], ARCHIVE_VIEW);

        await openMenuFor(user, 'Write tests');
        expect(screen.queryByRole('menuitem', { name: /^dispatch/i })).toBeNull();
        expect(screen.getByRole('menuitem', { name: /move to…/i })).toBeInTheDocument();
      });

      it('offers neither on a completed history row', async () => {
        const user = userEvent.setup();
        renderTasks([COMPLETED_FOLDER_ITEM], { ...COMPLETED, folders: [FOLDER] });

        await openMenuFor(user, 'Write tests');
        expect(screen.queryByRole('menuitem', { name: /^dispatch/i })).toBeNull();
      });
    });
  });
});

// ---------------------------------------------------------------------------
// Knowledge rows — an idea bound for the wiki: its own glyph, no labels, Dispatch to the wiki
// ---------------------------------------------------------------------------

const KNOWLEDGE_ITEM: Item = {
  ...BASE_ITEM,
  item_type: 'knowledge',
  title: 'Forgetting is the signal, not the failure',
};
const KNOWLEDGE_TITLE = KNOWLEDGE_ITEM.title;
const WRITABLE = { wiki: { writable: true } };

/** Open the row's ⋯ menu, then Classify as…, and wait for its first entry. */
async function openClassifySubmenu(
  user: ReturnType<typeof userEvent.setup>,
  title: string,
): Promise<void> {
  await openMenuFor(user, title);
  await user.hover(screen.getByRole('menuitem', { name: 'Classify as…' }));
  await user.keyboard('[ArrowRight]');
  await screen.findByRole('menuitem', { name: 'Task' });
}

/** The Classify as… entries in order — the open ⋯ menu's own entries come before them. */
function classifyEntryNames(): string[] {
  const names = menuEntryNames();
  return names.slice(names.indexOf('Task'));
}

describe('TaskRow — knowledge rows', () => {
  describe('the glyph', () => {
    it('fills the checkbox slot with the Knowledge lightbulb — no checkbox, no spacer', () => {
      renderTasks([KNOWLEDGE_ITEM], WRITABLE);

      const row = rowFor(KNOWLEDGE_TITLE);
      const slot = row.querySelector('[data-testid="type-glyph-slot"]');
      expect(slot).not.toBeNull();
      expect(slot).not.toHaveClass('hidden');
      expect(within(slot as HTMLElement).getByRole('img', { name: 'Knowledge' })).toBeVisible();
      expect(row.querySelector('[data-testid="checkbox-spacer"]')).not.toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /mark .* complete/i })).toBeNull();
    });

    it('offers no add-subtask affordance', () => {
      renderTasks([KNOWLEDGE_ITEM], WRITABLE);

      expect(screen.queryByRole('button', { name: 'Add subtask' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add story' })).not.toBeInTheDocument();
    });

    it('shows the lightbulb beside the tick box in select mode', async () => {
      const user = userEvent.setup();
      renderSelectableInbox([KNOWLEDGE_ITEM], true);

      await user.click(screen.getByRole('button', { name: 'Select' }));

      const glyph = screen.getByRole('img', { name: 'Knowledge' });
      expect(glyph.closest('button')).toHaveAttribute('aria-pressed');
    });
  });

  describe('Classify as… Knowledge', () => {
    it('offers Knowledge after Code when the wiki is writable', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], WRITABLE);

      await openClassifySubmenu(user, 'Write tests');

      const names = menuEntryNames();
      expect(names.indexOf('Knowledge')).toBe(names.indexOf('Code') + 1);
    });

    it('offers no Knowledge entry when the wiki is not writable', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM]);

      await openClassifySubmenu(user, 'Write tests');

      expect(screen.getByRole('menuitem', { name: 'Code' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Knowledge' })).not.toBeInTheDocument();
    });

    it('classifies as Knowledge in one write, and the row shows the lightbulb', async () => {
      mockUpdateItem.mockResolvedValue({ ...UNCLASSIFIED_ITEM, item_type: 'knowledge' });
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], WRITABLE);

      await openClassifySubmenu(user, 'Write tests');
      await user.keyboard('[ArrowDown][ArrowDown][Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          item_type: 'knowledge',
          due_date: null,
          due_time: null,
          recurrence: null,
          intended_project_id: null,
          intended_epic_id: null,
          folder_id: null,
        });
      });
      expect(within(rowFor('Write tests')).getByRole('img', { name: 'Knowledge' })).toBeVisible();
    });

    it('clears the folder label chip the row was wearing', async () => {
      mockUpdateItem.mockReturnValue(new Promise<Item>(() => {}));
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, folder_id: FOLDER.id, dispatched_at: null }], {
        folders: [FOLDER],
        ...WRITABLE,
      });
      expect(
        within(rowFor('Write tests')).getByRole('button', { name: 'Folder: Work' }),
      ).toBeInTheDocument();

      await openClassifySubmenu(user, 'Write tests');
      await user.keyboard('[ArrowDown][ArrowDown][Enter]');

      await waitFor(() => {
        expect(
          within(rowFor('Write tests')).queryByRole('button', { name: /folder:/i }),
        ).not.toBeInTheDocument();
      });
    });

    it('is still offered on a knowledge row, so a wrong guess flips back', async () => {
      mockUpdateItem.mockResolvedValue({ ...KNOWLEDGE_ITEM, item_type: 'task' });
      const user = userEvent.setup();
      renderTasks([KNOWLEDGE_ITEM], WRITABLE);

      await openClassifySubmenu(user, KNOWLEDGE_TITLE);
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { item_type: 'task' });
      });
    });

    it('is still offered on a knowledge row when the wiki is not writable', async () => {
      // A misconfigured deploy must not strand an idea: Task and Code still take it back.
      const user = userEvent.setup();
      renderTasks([KNOWLEDGE_ITEM]);

      await openClassifySubmenu(user, KNOWLEDGE_TITLE);

      expect(screen.getByRole('menuitem', { name: 'Code' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Knowledge' })).not.toBeInTheDocument();
    });
  });

  describe('the menu', () => {
    it('carries no label submenus — only Classify as…, Dispatch and Delete around them', async () => {
      const user = userEvent.setup();
      renderTasks([KNOWLEDGE_ITEM], { folders: [FOLDER], ...WRITABLE });

      await openMenuFor(user, KNOWLEDGE_TITLE);

      for (const label of ['Due date…', 'Priority…', 'Folder…', 'Project…', 'Epic…']) {
        expect(screen.queryByRole('menuitem', { name: label })).not.toBeInTheDocument();
      }
      expect(screen.getByRole('menuitem', { name: 'Classify as…' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Dispatch' })).toBeInTheDocument();
    });

    it('carries no label chips on the row, whatever priority it kept', () => {
      renderTasks([{ ...KNOWLEDGE_ITEM, priority: 'high' }], WRITABLE);

      const row = rowFor(KNOWLEDGE_TITLE);
      expect(within(row).queryByRole('button', { name: /folder|project|epic|priority/i })).toBe(
        null,
      );
    });
  });

  describe('Dispatch', () => {
    it('sends the row to the wiki, toasts "Sent to the wiki", and the row leaves', async () => {
      mockSendItemsToWiki.mockResolvedValue({ sent: ['item-1'] });
      const user = userEvent.setup();
      renderTasks([KNOWLEDGE_ITEM], WRITABLE);

      await openMenuFor(user, KNOWLEDGE_TITLE);
      await activateMenuItem(user, /^dispatch$/i);

      await waitFor(() => {
        expect(mockSendItemsToWiki).toHaveBeenCalledWith({ ids: ['item-1'] });
      });
      expect(await screen.findByText('Sent to the wiki')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.queryByText(KNOWLEDGE_TITLE)).not.toBeInTheDocument();
      });
    });

    it('keeps the row and announces nothing but the failure when the send fails', async () => {
      mockSendItemsToWiki.mockRejectedValue(new Error('502'));
      const user = userEvent.setup();
      renderTasks([KNOWLEDGE_ITEM], WRITABLE);

      await openMenuFor(user, KNOWLEDGE_TITLE);
      await activateMenuItem(user, /^dispatch$/i);

      expect(await screen.findByText("1 of 1 couldn't be dispatched")).toBeInTheDocument();
      expect(screen.queryByText('Sent to the wiki')).toBeNull();
      expect(screen.getByText(KNOWLEDGE_TITLE)).toBeInTheDocument();
    });

    it('wears the ready pip when the wiki is writable', () => {
      renderTasks([KNOWLEDGE_ITEM], WRITABLE);

      expect(screen.getByRole('img', { name: 'Ready to dispatch' })).toBeInTheDocument();
    });

    it('is disabled with "wiki not connected" — and no pip — when the wiki is not writable', async () => {
      const user = userEvent.setup();
      renderTasks([KNOWLEDGE_ITEM]);

      expect(screen.queryByRole('img', { name: 'Ready to dispatch' })).not.toBeInTheDocument();
      await openMenuFor(user, KNOWLEDGE_TITLE);
      const dispatchItem = screen.getByRole('menuitem', { name: /^dispatch$/i });
      expect(dispatchItem).toHaveAttribute('aria-disabled', 'true');
      expect(dispatchItem).toHaveAttribute('title', 'Not ready — wiki not connected');
    });

    it('is disabled with "has subtasks" on a knowledge row that has children', async () => {
      // Defensive: the shape gate never retypes a parent, but a row that arrived this way can't
      // go to the wiki as one notes file.
      const user = userEvent.setup();
      renderTasks([KNOWLEDGE_ITEM, CHILD_ITEM], WRITABLE);

      await openMenuFor(user, KNOWLEDGE_TITLE);
      const dispatchItem = screen.getByRole('menuitem', { name: /^dispatch$/i });
      expect(dispatchItem).toHaveAttribute('aria-disabled', 'true');
      expect(dispatchItem).toHaveAttribute('title', 'Not ready — has subtasks');
    });
  });
});

// ---------------------------------------------------------------------------
// Research rows — an open question bound for a written-up report in the Reader: its own glyph,
// no labels, notes as the brief, Dispatch to the research Routine
// ---------------------------------------------------------------------------

const RESEARCH_ITEM: Item = {
  ...BASE_ITEM,
  item_type: 'research',
  title: 'Is a cold-climate heat pump worth it for our Chicago house?',
};
const RESEARCH_TITLE = RESEARCH_ITEM.title;
const RESEARCH_ON = { researchConfigured: true };

describe('TaskRow — research rows', () => {
  describe('the glyph', () => {
    it('fills the checkbox slot with the Research binoculars — no checkbox, no spacer', () => {
      renderTasks([RESEARCH_ITEM], RESEARCH_ON);

      const row = rowFor(RESEARCH_TITLE);
      const slot = row.querySelector('[data-testid="type-glyph-slot"]');
      expect(slot).not.toBeNull();
      expect(slot).not.toHaveClass('hidden');
      expect(within(slot as HTMLElement).getByRole('img', { name: 'Research' })).toBeVisible();
      expect(row.querySelector('[data-testid="checkbox-spacer"]')).not.toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /mark .* complete/i })).toBeNull();
    });

    it('offers no add-subtask affordance', () => {
      renderTasks([RESEARCH_ITEM], RESEARCH_ON);

      expect(screen.queryByRole('button', { name: 'Add subtask' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add story' })).not.toBeInTheDocument();
    });

    it('shows the binoculars beside the tick box in select mode', async () => {
      const user = userEvent.setup();
      renderSelectableInbox([RESEARCH_ITEM], false, true);

      await user.click(screen.getByRole('button', { name: 'Select' }));

      const glyph = screen.getByRole('img', { name: 'Research' });
      expect(glyph.closest('button')).toHaveAttribute('aria-pressed');
    });
  });

  describe('Classify as… Research', () => {
    it('offers Research after Knowledge when both destinations are connected', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], { ...WRITABLE, ...RESEARCH_ON });

      await openClassifySubmenu(user, 'Write tests');

      expect(classifyEntryNames()).toEqual(['Task', 'Code', 'Knowledge', 'Research']);
    });

    it('offers Research straight after Code when only research is connected', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], RESEARCH_ON);

      await openClassifySubmenu(user, 'Write tests');

      expect(classifyEntryNames()).toEqual(['Task', 'Code', 'Research']);
    });

    it('offers no Research entry when research is not connected', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], WRITABLE);

      await openClassifySubmenu(user, 'Write tests');

      expect(classifyEntryNames()).toEqual(['Task', 'Code', 'Knowledge']);
    });

    it('classifies as Research in one write that clears every label, and shows the binoculars', async () => {
      mockUpdateItem.mockResolvedValue({ ...UNCLASSIFIED_ITEM, item_type: 'research' });
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], RESEARCH_ON);

      await openClassifySubmenu(user, 'Write tests');
      await user.keyboard('[ArrowDown][ArrowDown][Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          item_type: 'research',
          due_date: null,
          due_time: null,
          recurrence: null,
          intended_project_id: null,
          intended_epic_id: null,
          folder_id: null,
        });
      });
      expect(within(rowFor('Write tests')).getByRole('img', { name: 'Research' })).toBeVisible();
    });

    it('is still offered on a research row, so a wrong guess flips back', async () => {
      mockUpdateItem.mockResolvedValue({ ...RESEARCH_ITEM, item_type: 'task' });
      const user = userEvent.setup();
      renderTasks([RESEARCH_ITEM], RESEARCH_ON);

      await openClassifySubmenu(user, RESEARCH_TITLE);
      await user.keyboard('[Enter]');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { item_type: 'task' });
      });
    });

    it('is still offered on a research row when research is not connected', async () => {
      // A misconfigured deploy must not strand a question: Task and Code still take it back.
      const user = userEvent.setup();
      renderTasks([RESEARCH_ITEM]);

      await openClassifySubmenu(user, RESEARCH_TITLE);

      expect(screen.getByRole('menuitem', { name: 'Code' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Research' })).not.toBeInTheDocument();
    });
  });

  describe('the menu', () => {
    it('carries no label submenus — only Classify as…, Dispatch and Delete around them', async () => {
      const user = userEvent.setup();
      renderTasks([RESEARCH_ITEM], { folders: [FOLDER], ...RESEARCH_ON });

      await openMenuFor(user, RESEARCH_TITLE);

      for (const label of ['Due date…', 'Priority…', 'Folder…', 'Project…', 'Epic…']) {
        expect(screen.queryByRole('menuitem', { name: label })).not.toBeInTheDocument();
      }
      expect(screen.getByRole('menuitem', { name: 'Classify as…' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Dispatch' })).toBeInTheDocument();
    });

    it('carries no label chips on the row, whatever priority it kept', () => {
      renderTasks([{ ...RESEARCH_ITEM, priority: 'high' }], RESEARCH_ON);

      const row = rowFor(RESEARCH_TITLE);
      expect(within(row).queryByRole('button', { name: /folder|project|epic|priority/i })).toBe(
        null,
      );
    });
  });

  describe('the brief', () => {
    it('is the notes: Open details edits them and saves the change', async () => {
      mockUpdateItem.mockResolvedValue({
        ...RESEARCH_ITEM,
        notes: 'Compare ASHP vs ground-source',
      });
      const user = userEvent.setup();
      renderTasks([RESEARCH_ITEM], RESEARCH_ON);

      const panel = await openDetails(user);
      await user.type(
        within(panel).getByRole('textbox', { name: 'Notes' }),
        'Compare ASHP vs ground-source',
      );
      await user.click(within(panel).getByRole('button', { name: 'Save notes' }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          notes: 'Compare ASHP vs ground-source',
        });
      });
    });
  });

  describe('Dispatch', () => {
    it('sends the row to research, toasts a link to the Reader, and the row leaves', async () => {
      mockSendItemsToResearch.mockResolvedValue({ posts: [] });
      const user = userEvent.setup();
      renderTasks([RESEARCH_ITEM], RESEARCH_ON);

      await openMenuFor(user, RESEARCH_TITLE);
      await activateMenuItem(user, /^dispatch$/i);

      await waitFor(() => {
        expect(mockSendItemsToResearch).toHaveBeenCalledWith({ ids: ['item-1'] });
      });
      expect(
        await screen.findByRole('link', { name: 'Sent 1 question to research' }),
      ).toHaveAttribute('href', '/reader');
      await waitFor(() => {
        expect(screen.queryByText(RESEARCH_TITLE)).not.toBeInTheDocument();
      });
    });

    it('keeps the row and announces nothing but the failure when the send fails', async () => {
      mockSendItemsToResearch.mockRejectedValue(new Error('502'));
      const user = userEvent.setup();
      renderTasks([RESEARCH_ITEM], RESEARCH_ON);

      await openMenuFor(user, RESEARCH_TITLE);
      await activateMenuItem(user, /^dispatch$/i);

      expect(await screen.findByText("1 of 1 couldn't be dispatched")).toBeInTheDocument();
      expect(screen.queryByText('Sent 1 question to research')).toBeNull();
      expect(screen.getByText(RESEARCH_TITLE)).toBeInTheDocument();
    });

    it('wears the ready pip when research is connected', () => {
      renderTasks([RESEARCH_ITEM], RESEARCH_ON);

      expect(screen.getByRole('img', { name: 'Ready to dispatch' })).toBeInTheDocument();
    });

    it('is disabled with "research not connected" — and no pip — when it is not', async () => {
      const user = userEvent.setup();
      renderTasks([RESEARCH_ITEM]);

      expect(screen.queryByRole('img', { name: 'Ready to dispatch' })).not.toBeInTheDocument();
      await openMenuFor(user, RESEARCH_TITLE);
      const dispatchItem = screen.getByRole('menuitem', { name: /^dispatch$/i });
      expect(dispatchItem).toHaveAttribute('aria-disabled', 'true');
      expect(dispatchItem).toHaveAttribute('title', 'Not ready — research not connected');
      expect(mockSendItemsToResearch).not.toHaveBeenCalled();
    });

    it('is disabled with "has subtasks" on a research row that has children', async () => {
      // Defensive: the shape gate never retypes a parent, but a row that arrived this way can't
      // go out as one brief.
      const user = userEvent.setup();
      renderTasks([RESEARCH_ITEM, CHILD_ITEM], RESEARCH_ON);

      await openMenuFor(user, RESEARCH_TITLE);
      const dispatchItem = screen.getByRole('menuitem', { name: /^dispatch$/i });
      expect(dispatchItem).toHaveAttribute('aria-disabled', 'true');
      expect(dispatchItem).toHaveAttribute('title', 'Not ready — has subtasks');
    });
  });
});

// ---------------------------------------------------------------------------
// Article rows — a link bound for the Reader by way of Instapaper: its own glyph, no labels, and
// no provenance mark on one that was captured as an article
// ---------------------------------------------------------------------------

const ARTICLE_ITEM: Item = {
  ...BASE_ITEM,
  item_type: 'article',
  title: 'https://example.com/ferries',
};
const ARTICLE_TITLE = ARTICLE_ITEM.title;
const INSTAPAPER_ON = { instapaperConfigured: true };

describe('TaskRow — article rows', () => {
  it('fills the checkbox slot with the Article book — no checkbox, no spacer, no subtasks', () => {
    renderTasks([ARTICLE_ITEM], INSTAPAPER_ON);

    const row = rowFor(ARTICLE_TITLE);
    const slot = row.querySelector('[data-testid="type-glyph-slot"]');
    expect(slot).not.toBeNull();
    expect(within(slot as HTMLElement).getByRole('img', { name: 'Article' })).toBeVisible();
    expect(row.querySelector('[data-testid="checkbox-spacer"]')).not.toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: /mark .* complete/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add subtask' })).not.toBeInTheDocument();
  });

  it('shows the book beside the tick box in select mode', async () => {
    const user = userEvent.setup();
    renderSelectableInbox([ARTICLE_ITEM]);

    await user.click(screen.getByRole('button', { name: 'Select' }));

    expect(screen.getByRole('img', { name: 'Article' }).closest('button')).toHaveAttribute(
      'aria-pressed',
    );
  });

  it('makes no promise that an unjudged article will be classified', () => {
    renderTasks([ARTICLE_ITEM], INSTAPAPER_ON);

    expect(screen.queryByRole('img', { name: 'Not yet classified' })).toBeNull();
  });

  it('still marks an article the classifier judged', () => {
    renderTasks(
      [
        {
          ...ARTICLE_ITEM,
          classified_at: '2026-08-01T09:00:00Z',
          classified_provider: 'anthropic',
        },
      ],
      INSTAPAPER_ON,
    );

    expect(screen.getByRole('img', { name: 'Labelled by the classifier' })).toBeInTheDocument();
  });

  it('carries no label submenus', async () => {
    const user = userEvent.setup();
    renderTasks([ARTICLE_ITEM], { folders: [FOLDER], ...INSTAPAPER_ON });

    await openMenuFor(user, ARTICLE_TITLE);

    for (const label of ['Due date…', 'Priority…', 'Folder…', 'Project…', 'Epic…']) {
      expect(screen.queryByRole('menuitem', { name: label })).not.toBeInTheDocument();
    }
    expect(screen.getByRole('menuitem', { name: 'Classify as…' })).toBeInTheDocument();
  });

  describe('Classify as… Article', () => {
    it('comes last when every destination is connected', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], { ...WRITABLE, ...RESEARCH_ON, ...INSTAPAPER_ON });

      await openClassifySubmenu(user, 'Write tests');

      expect(classifyEntryNames()).toEqual(['Task', 'Code', 'Knowledge', 'Research', 'Article']);
    });

    it('is not offered when Instapaper is not connected', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], { ...WRITABLE, ...RESEARCH_ON });

      await openClassifySubmenu(user, 'Write tests');

      expect(classifyEntryNames()).toEqual(['Task', 'Code', 'Knowledge', 'Research']);
    });

    it('sets the type', async () => {
      mockUpdateItem.mockResolvedValue({ ...UNCLASSIFIED_ITEM, item_type: 'article' });
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], INSTAPAPER_ON);

      await openClassifySubmenu(user, 'Write tests');
      await activateMenuItem(user, /^article$/i);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith(
          UNCLASSIFIED_ITEM.id,
          expect.objectContaining({ item_type: 'article' }),
        );
      });
    });
  });

  describe('Dispatch', () => {
    it('sends the link, toasts a link to the Reader, and the row leaves', async () => {
      mockSendArticles.mockResolvedValue({ sent: ['item-1'], unsent: [] });
      const user = userEvent.setup();
      renderTasks([ARTICLE_ITEM], INSTAPAPER_ON);

      expect(screen.getByRole('img', { name: 'Ready to dispatch' })).toBeInTheDocument();
      await openMenuFor(user, ARTICLE_TITLE);
      await activateMenuItem(user, /^dispatch$/i);

      expect(
        await screen.findByRole('link', {
          name: 'Sent 1 article to Reader — it lands within a few minutes',
        }),
      ).toHaveAttribute('href', '/reader');
      expect(mockSendArticles).toHaveBeenCalledWith({ ids: ['item-1'] });
      await waitFor(() => {
        expect(screen.queryByText(ARTICLE_TITLE)).not.toBeInTheDocument();
      });
    });

    it('keeps the row and gives the reason when the link was refused', async () => {
      mockSendArticles.mockResolvedValue({
        sent: [],
        unsent: [{ id: 'item-1', reason: 'Instapaper refused the link' }],
      });
      const user = userEvent.setup();
      renderTasks([ARTICLE_ITEM], INSTAPAPER_ON);

      await openMenuFor(user, ARTICLE_TITLE);
      await activateMenuItem(user, /^dispatch$/i);

      expect(
        await screen.findByText("1 of 1 couldn't be dispatched — Instapaper refused the link"),
      ).toBeInTheDocument();
      expect(screen.queryByText(/to Reader/)).toBeNull();
      expect(screen.getByText(ARTICLE_TITLE)).toBeInTheDocument();
    });

    it.each([
      ['Instapaper not connected', ARTICLE_ITEM, {}],
      ['needs a link', { ...ARTICLE_ITEM, title: 'that ferry piece' }, INSTAPAPER_ON],
      [
        'has more than one link',
        { ...ARTICLE_ITEM, title: 'https://example.com/1 https://example.com/2' },
        INSTAPAPER_ON,
      ],
    ])('is disabled with "%s", and no pip', async (blocker, row, options) => {
      const user = userEvent.setup();
      renderTasks([row], options);

      expect(screen.queryByRole('img', { name: 'Ready to dispatch' })).not.toBeInTheDocument();
      await openMenuFor(user, row.title);
      const dispatchItem = screen.getByRole('menuitem', { name: /^dispatch$/i });
      expect(dispatchItem).toHaveAttribute('aria-disabled', 'true');
      expect(dispatchItem).toHaveAttribute('title', `Not ready — ${blocker}`);
    });
  });
});

// ---------------------------------------------------------------------------
// ALF-129 — epics constructed in the inbox (code parents + the epic conversion)
// ---------------------------------------------------------------------------

describe('TaskRow — epic construction (ALF-129)', () => {
  const CODE_PARENT: Item = {
    ...BASE_ITEM,
    id: 'cp-1',
    title: 'Construction inbox',
    item_type: 'code',
  };
  const CODE_CHILDREN: Item[] = [
    { ...BASE_ITEM, id: 'cc-1', title: 'S1', item_type: 'code', parent_id: 'cp-1', sort_order: 1 },
    { ...BASE_ITEM, id: 'cc-2', title: 'S2', item_type: 'code', parent_id: 'cp-1', sort_order: 2 },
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

  const CONVERTED_STORY_1 = {
    item_id: 'cc-1',
    project_id: 'p1',
    epic_id: 'server-epic',
    ref_number: 42,
    ref: 'ALF-42',
    factory_state: 'needs_refinement' as const,
    lane: 'human' as const,
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    requires_refinement: true,
    created_at: '2025-01-02T00:00:00Z',
    done_at: null,
    updated_at: '2025-01-02T00:00:00Z',
    priority: -2,
    priority_rev: 0,
  };

  const CONVERTED = {
    epic: {
      id: 'server-epic',
      project_id: 'p1',
      name: 'Construction inbox',
      notes: null,
      ref_number: 40,
      ref: 'ALF-40',
      archived_at: null,
      spec_path: null,
      spec_sha: null,
      spec_markdown: null,
      refinement_pr_url: null,
      created_at: '2025-01-02T00:00:00Z',
    },
    stories: [
      CONVERTED_STORY_1,
      { ...CONVERTED_STORY_1, item_id: 'cc-2', ref_number: 41, ref: 'ALF-41', priority: -1 },
    ],
  };

  describe('the code child row shape', () => {
    it('renders under its parent with the Code icon, no checkbox, and no add affordance', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_PARENT, ...CODE_CHILDREN]);

      await expandRow(user, 'Construction inbox');
      const childRow = rowFor('S1');
      expect(within(childRow).getByRole('img', { name: 'Code' })).toBeInTheDocument();
      expect(within(childRow).queryByRole('button', { name: /mark .* complete/i })).toBeNull();
      expect(within(childRow).queryByRole('button', { name: 'Add story' })).toBeNull();
      expect(within(childRow).queryByRole('button', { name: 'Add subtask' })).toBeNull();
    });

    it('offers no dispatch entry in a code child’s menu (it converts with its parent)', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_PARENT, ...CODE_CHILDREN]);

      await expandRow(user, 'Construction inbox');
      await openMenuFor(user, 'S1');
      expect(screen.queryByRole('menuitem', { name: /^dispatch/i })).toBeNull();
      expect(screen.queryByRole('menuitem', { name: /add story/i })).toBeNull();
    });

    it('offers Move up / Move down on a code child, like a task subtask', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_PARENT, ...CODE_CHILDREN]);

      await expandRow(user, 'Construction inbox');
      await openMenuFor(user, 'S2');
      expect(screen.getByRole('menuitem', { name: /move up/i })).toBeInTheDocument();
    });
  });

  describe('the add-story capture box', () => {
    it('opens with an "Add story…" placeholder on a code parent', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_PARENT]);

      await user.click(screen.getByRole('button', { name: 'Add story' }));
      expect(await screen.findByPlaceholderText('Add story…')).toBeInTheDocument();
    });
  });

  describe('the code parent dispatch', () => {
    it('keeps the "…" on Dispatch when the project dialog will open (no intended project)', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_PARENT, ...CODE_CHILDREN], { projects: [PROJECT] });

      await openMenuFor(user, 'Construction inbox');
      expect(screen.getByRole('menuitem', { name: 'Dispatch…' })).toBeInTheDocument();
    });

    it('drops the "…" and converts immediately when an intended project is set', async () => {
      mockConvertToCodeEpic.mockResolvedValue(CONVERTED);
      const user = userEvent.setup();
      renderTasks([{ ...CODE_PARENT, intended_project_id: 'p1' }, ...CODE_CHILDREN], {
        projects: [PROJECT],
      });

      await openMenuFor(user, 'Construction inbox');
      await activateMenuItem(user, /^dispatch$/i);

      // No dialog opens — the conversion fires straight away…
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => {
        expect(mockConvertToCodeEpic).toHaveBeenCalledWith('cp-1', 'p1');
      });
      // …the toast announces the epic + story count, deep-linked to the project board…
      expect(
        await screen.findByRole('link', { name: 'Created ALF-40 · 2 stories' }),
      ).toHaveAttribute('href', '/code/p1');
      // …and the parent row (with its children) has left the inbox.
      await waitFor(() => {
        expect(screen.queryByText('Construction inbox')).not.toBeInTheDocument();
      });
      expect(screen.queryByText('S1')).not.toBeInTheDocument();
    });

    it('opens the project-only epic gate when no intended project is set, then converts', async () => {
      mockConvertToCodeEpic.mockResolvedValue(CONVERTED);
      const user = userEvent.setup();
      renderTasks([CODE_PARENT, ...CODE_CHILDREN], { projects: [PROJECT] });

      await openMenuFor(user, 'Construction inbox');
      await activateMenuItem(user, /^dispatch…$/i);

      const dialog = await screen.findByRole('dialog', { name: /send to code module/i });
      // The read-only preview lists the epic name and the ordered story titles — no epic picker.
      const preview = within(dialog).getByTestId('epic-gate-preview');
      expect(preview).toHaveTextContent('Construction inbox');
      const storyTitles = within(preview)
        .getAllByRole('listitem')
        .map((li) => li.textContent);
      expect(storyTitles).toEqual(['S1', 'S2']);
      expect(within(dialog).queryByRole('listbox', { name: /epic/i })).toBeNull();

      // Confirm is disabled until a project is chosen.
      const confirm = within(dialog).getByRole('button', { name: /^send to code$/i });
      expect(confirm).toBeDisabled();
      await user.click(within(dialog).getByRole('option', { name: /alfred/i }));
      await user.click(confirm);

      await waitFor(() => {
        expect(mockConvertToCodeEpic).toHaveBeenCalledWith('cp-1', 'p1');
      });
      await waitFor(() => {
        expect(screen.queryByText('Construction inbox')).not.toBeInTheDocument();
      });
    });

    it('disables Dispatch while a story in the group is still saving', async () => {
      // The conversion RPC needs real ids for the parent AND every child.
      const user = userEvent.setup();
      renderTasks(
        [
          { ...CODE_PARENT, intended_project_id: 'p1' },
          { ...CODE_CHILDREN[0], id: 'temp-story' } as Item,
        ],
        { projects: [PROJECT] },
      );

      await openMenuFor(user, 'Construction inbox');
      const dispatchItem = screen.getByRole('menuitem', { name: /^dispatch$/i });
      expect(dispatchItem).toHaveAttribute('aria-disabled', 'true');
      expect(dispatchItem).toHaveAttribute('title', 'Not ready — still saving');
    });
  });

  describe('a decomposed TASK is filed, not converted (ALF-185)', () => {
    it('dispatches to its folder — the epic path belongs to code rows now', async () => {
      mockUpdateItem.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks(
        [
          { ...BASE_ITEM, folder_id: FOLDER.id },
          { ...CHILD_ITEM, folder_id: FOLDER.id },
        ],
        {
          folders: [FOLDER],
          projects: [PROJECT],
        },
      );

      await openMenuFor(user, 'Write tests');
      expect(screen.queryByRole('menuitem', { name: /convert to code/i })).toBeNull();
      await activateMenuItem(user, /^dispatch$/i);

      // The row plays its send-off first, so wait for the PATCH rather than reading it the
      // instant the menu item is activated.
      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { dispatched: true });
      });
      expect(mockConvertToCodeEpic).not.toHaveBeenCalled();
    });
  });
});

// 2026-06-01 is a Monday — the weekly anchor for these recurrence fixtures.
const RECURRING_ITEM: Item = {
  ...BASE_ITEM,
  due_date: '2026-06-01',
  occurrence_index: 1,
  recurrence: { freq: 'weekly', interval: 1, byweekday: [1], end: { type: 'never' } },
};

describe('TaskRow — recurrence', () => {
  it('shows a recurrence chip on a top-level recurring task row', () => {
    renderTasks([RECURRING_ITEM]);
    expect(screen.getByRole('button', { name: 'Repeats: Weekly on Mon' })).toBeInTheDocument();
  });

  it('does not show a recurrence chip on a non-recurring task', () => {
    renderTasks([BASE_ITEM]);
    expect(screen.queryByRole('button', { name: /repeats:/i })).not.toBeInTheDocument();
  });
});

/**
 * The capture entrance (ALF-20): a freshly-added row animates in — its height expands from 0,
 * pushing the rows below it down, while its content fades and slides in from above. The trigger
 * is the optimistic temp id every just-inserted row carries until the server reconcile swaps it
 * for the real id, so server-seeded rows (a page load, a view switch) never animate.
 */
/**
 * A row's OWN entrance wrapper (a direct child of its <li>), or null when the row is not
 * animating in. Scoped to `:scope >` so a parent doesn't match a nested subtask's wrapper.
 */
function entranceWrapperFor(title: string): HTMLElement | null {
  const li = screen.getByText(title).closest('li');
  if (!li) throw new Error('task row <li> not found');
  return li.querySelector<HTMLElement>(':scope > [data-testid="animated-height-enter"]');
}

describe('TaskRow entrance animation', () => {
  const TEMP_ITEM: Item = {
    ...BASE_ITEM,
    id: 'temp-abc',
    title: 'Just captured',
    item_type: 'unclassified',
  };

  it('wraps a freshly-added (temp-id) row in the height-expand entrance', () => {
    renderTasks([TEMP_ITEM]);
    const wrapper = entranceWrapperFor('Just captured');
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveClass('animate-expand-y', 'motion-reduce:animate-none');
  });

  it('does not animate a server-seeded (real-id) row', () => {
    renderTasks([BASE_ITEM]);
    expect(entranceWrapperFor('Write tests')).toBeNull();
  });

  it('animates a freshly-added subtask but not its already-present siblings', () => {
    const parent: Item = { ...BASE_ITEM, id: 'parent-1', title: 'Parent' };
    const existingChild: Item = {
      ...CHILD_ITEM,
      id: 'child-real',
      title: 'Existing subtask',
      parent_id: 'parent-1',
    };
    const newChild: Item = {
      ...CHILD_ITEM,
      id: 'temp-child',
      title: 'New subtask',
      parent_id: 'parent-1',
      created_at: '2025-01-01T12:00:00Z',
    };
    renderTasks([parent, existingChild, newChild]);

    expect(entranceWrapperFor('New subtask')).not.toBeNull();
    expect(entranceWrapperFor('Existing subtask')).toBeNull();
    expect(entranceWrapperFor('Parent')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ALF-67 — row badges, the ⋯ menu's "Open details", and the auto-saving detail panel
// ---------------------------------------------------------------------------

/**
 * Open the root row's ⋯ menu and choose "Open details", revealing the inline detail panel.
 * Uses the FIRST "More actions" button so an expanded subtree (whose child rows carry their own
 * menu) doesn't make the query ambiguous.
 */
async function openDetails(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  const [moreActions] = screen.getAllByRole('button', { name: /more actions/i });
  if (!moreActions) throw new Error('no "More actions" button found');
  await user.click(moreActions);
  await screen.findByRole('menu');
  await activateMenuItem(user, /open details/i);
  return screen.getByTestId('task-detail-panel');
}

describe('TaskRow — row badges (ALF-67)', () => {
  it('renders the priority symbol-only on the row (no visible label, aria-label intact)', () => {
    renderTasks([{ ...BASE_ITEM, priority: 'high' }]);
    const badge = screen.getByRole('button', { name: 'Priority: High' });
    // Symbol-only: the level word is not rendered as visible text on the row.
    expect(badge).not.toHaveTextContent('High');
  });

  it('shows the subtask count as completed/total of the direct subtasks', () => {
    const done: Item = { ...CHILD_ITEM, id: 'c1', status: 'completed' };
    const open: Item = { ...CHILD_ITEM, id: 'c2', title: 'Open one' };
    renderTasks([BASE_ITEM, done, open]);
    expect(screen.getByText('1/2')).toBeInTheDocument();
  });

  it('shows no subtask-count badge when the task has no subtasks', () => {
    renderTasks([BASE_ITEM]);
    expect(screen.queryByText(/^\d+\/\d+$/)).not.toBeInTheDocument();
  });

  it('keeps the subtask-count badge while the subtree is expanded', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM, CHILD_ITEM]);
    expect(screen.getByText('0/1')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
    expect(screen.getByText('0/1')).toBeInTheDocument();
  });

  it('shows a one-line notes preview beneath the title when notes exist', () => {
    renderTasks([{ ...BASE_ITEM, notes: 'Compare three vendors first' }]);
    expect(screen.getByText('Compare three vendors first')).toBeInTheDocument();
  });

  it('shows no notes preview when the task has no notes', () => {
    renderTasks([BASE_ITEM]);
    expect(screen.queryByText(/vendors/i)).not.toBeInTheDocument();
  });

  it('does not open the detail panel when the due-date badge is clicked (display-only)', async () => {
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31' }]);
    await user.click(screen.getByRole('button', { name: /due date:/i }));
    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
  });
});

describe('TaskRow — ⋯ menu (ALF-67)', () => {
  it('leads a task menu with "Open details", then the mobile-only "Add subtask"', async () => {
    // On a task row "Open details" leads (the primary action); below the divider the `md:hidden`
    // "Add subtask" affordance is the next item (ALF-118). Separators aren't menuitems, so among
    // the menuitems "Add subtask" is index 1 right after "Open details" at index 0 (jsdom keeps
    // the `md:hidden` item present since media queries don't apply).
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await screen.findByRole('menu');
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveAccessibleName(/open details/i);
    expect(items[1]).toHaveAccessibleName(/add subtask/i);
  });

  it('leads a non-task menu with "Open details" (no Add subtask item)', async () => {
    // A code/unclassified row nests no subtasks, so it has no "Add subtask" item — "Open
    // details" is the first entry, exactly as before ALF-118.
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, item_type: 'code' }]);
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await screen.findByRole('menu');
    expect(screen.getAllByRole('menuitem')[0]).toHaveAccessibleName(/open details/i);
  });

  // ALF-67 pulled flat "Set due date / Set priority / Add notes" entries out of this menu
  // because each one only opened somewhere else. Due date and priority came back as SUBMENUS,
  // which set a value in place from a list — see the label-group block for those. Notes did
  // not, and won't: a textarea is not a menu.
  it('still offers no Add notes entry', async () => {
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31', notes: 'hi', priority: 'high' }]);
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await screen.findByRole('menu');
    expect(screen.queryByRole('menuitem', { name: /notes/i })).not.toBeInTheDocument();
  });

  it('does not offer a Duplicate entry (deferred)', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await screen.findByRole('menu');
    expect(screen.queryByRole('menuitem', { name: /duplicate/i })).not.toBeInTheDocument();
  });

  it('offers Dispatch and Delete on an Inbox row, and no Move to…', async () => {
    // Inside the Inbox a folder is a LABEL (the chip) that Dispatch acts on, not a move.
    const user = userEvent.setup();
    renderTasks([BASE_ITEM], { folders: [FOLDER] });
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await screen.findByRole('menu');
    expect(screen.getByRole('menuitem', { name: /^dispatch$/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /^delete$/i })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /move to/i })).toBeNull();
  });

  it('still offers Move to… and Delete on a filed row', async () => {
    const user = userEvent.setup();
    renderTasks([FILED_ITEM], ARCHIVE_VIEW);
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await screen.findByRole('menu');
    expect(screen.getByRole('menuitem', { name: /move to/i })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /^delete$/i })).toBeInTheDocument();
  });
});

describe('TaskRow — detail panel (ALF-67)', () => {
  it('opens the inline detail panel from "Open details"', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
    await openDetails(user);
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
  });

  it('toggles the detail panel closed when "Open details" is chosen again', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);
    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await screen.findByRole('menu');
    await activateMenuItem(user, /open details/i);
    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
  });

  it('opening the detail panel does NOT expand the subtask tree', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM, CHILD_ITEM]);
    await openDetails(user);
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Subtasks' })).not.toBeInTheDocument();
  });

  it('shows the Due, Repeat and Priority chips plus a Notes editor for a top-level task', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);
    expect(screen.getByRole('button', { name: 'Due date' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Repeat' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Priority' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Notes' })).toBeInTheDocument();
  });

  it('offers a notes Save action but still no Cancel / Close (chip edits auto-save)', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    const panel = await openDetails(user);
    expect(within(panel).getByRole('button', { name: 'Save notes' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^cancel$/i })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^close$/i })).not.toBeInTheDocument();
  });

  it('auto-saves a priority pick and closes the popover', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, priority: 'high' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Priority' }));
    await user.click(await screen.findByRole('menuitem', { name: 'High' }));

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { priority: 'high' });
    });
  });

  it('auto-saves a repeat preset (stamping today as the anchor when there is no due date)', async () => {
    mockUpdateItem.mockResolvedValue(BASE_ITEM);
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Repeat' }));
    await user.click(await screen.findByRole('button', { name: 'Daily' }));

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalled();
    });
    const patch = mockUpdateItem.mock.calls.find((call) => call[0] === 'item-1')?.[1];
    // A daily rule is saved, and today is stamped as the anchor since the task had no due date.
    expect(patch).toMatchObject({ recurrence: { freq: 'daily' }, due_date: todayISODate() });
  });

  it('auto-saves a due date picked from the calendar (Today)', async () => {
    mockUpdateItem.mockResolvedValue(BASE_ITEM);
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(await screen.findByRole('button', { name: /^today$/i }));

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: todayISODate() });
    });
  });

  it('clears the due date (and its recurrence) from the calendar footer', async () => {
    mockUpdateItem.mockResolvedValue(BASE_ITEM);
    const user = userEvent.setup();
    renderTasks([
      {
        ...BASE_ITEM,
        due_date: '2099-12-31',
        recurrence: { freq: 'daily', interval: 1, end: { type: 'never' } },
      },
    ]);
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Due date' }));
    await user.click(await screen.findByRole('button', { name: /^clear$/i }));

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: null, recurrence: null });
    });
  });

  describe('due time', () => {
    it('sets a time on an undated task, dating it today, and leaves the picker open', async () => {
      mockUpdateItem.mockResolvedValue({
        ...BASE_ITEM,
        due_date: todayISODate(),
        due_time: '15:00:00',
      });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM]);
      await openDetails(user);

      await user.click(screen.getByRole('button', { name: 'Due date' }));
      await user.click(await screen.findByRole('button', { name: 'Add time' }));
      await user.type(screen.getByLabelText('Due time'), '15:00{Enter}');

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          due_date: todayISODate(),
          due_time: '15:00',
        });
      });
      expect(screen.getByLabelText('Due time')).toBeInTheDocument();
    });

    it('sends only the time for a task that already has a date', async () => {
      mockUpdateItem.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31' }]);
      await openDetails(user);

      await user.click(screen.getByRole('button', { name: 'Due date' }));
      await user.click(await screen.findByRole('button', { name: 'Add time' }));
      await user.type(screen.getByLabelText('Due time'), '09:30');
      await user.tab();

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_time: '09:30' });
      });
    });

    it('× clears just the time', async () => {
      mockUpdateItem.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31', due_time: '15:00:00' }]);
      await openDetails(user);

      await user.click(screen.getByRole('button', { name: 'Due date' }));
      expect(await screen.findByLabelText('Due time')).toHaveValue('15:00');
      await user.click(screen.getByRole('button', { name: 'Clear time' }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_time: null });
      });
    });

    it('a day pick keeps the time — the patch carries only the date', async () => {
      mockUpdateItem.mockResolvedValue({
        ...BASE_ITEM,
        due_date: todayISODate(),
        due_time: '15:00:00',
      });
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31', due_time: '15:00:00' }]);
      await openDetails(user);

      expect(screen.getByRole('button', { name: 'Due date' })).toHaveTextContent(
        'Dec 31, 2099 3 PM',
      );
      await user.click(screen.getByRole('button', { name: 'Due date' }));
      await user.click(await screen.findByRole('button', { name: /^today$/i }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: todayISODate() });
      });
      expect(screen.getByRole('button', { name: 'Due date' })).toHaveTextContent(/^Today 3 PM$/);
    });

    it('clearing the date clears its time too', async () => {
      mockUpdateItem.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31', due_time: '15:00:00' }]);
      await openDetails(user);

      await user.click(screen.getByRole('button', { name: 'Due date' }));
      await user.click(await screen.findByRole('button', { name: /^clear$/i }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: null, due_time: null });
      });
    });
  });

  it('auto-saves notes on blur', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Buy milk' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    const notes = screen.getByRole('textbox', { name: 'Notes' });
    await user.type(notes, 'Buy milk');
    await user.tab();

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { notes: 'Buy milk' });
    });
  });

  it('saves notes from the Save button', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Buy milk' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    const panel = await openDetails(user);

    await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'Buy milk');
    await user.click(within(panel).getByRole('button', { name: 'Save notes' }));

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { notes: 'Buy milk' });
    });
  });

  it('opens notes stored with trailing whitespace as saved, not as an edit', async () => {
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, notes: 'Existing\n' }]);
    await openDetails(user);
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveAttribute('data-unsaved', 'false');
  });

  it('disables the notes Save button until the draft differs from the stored notes', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Existing!' });
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, notes: 'Existing' }]);
    const panel = await openDetails(user);
    const save = within(panel).getByRole('button', { name: 'Save notes' });

    expect(save).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Notes' }), '!');
    expect(save).toBeEnabled();
    // What a reload for a new deployment waits on (ALF-297).
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveAttribute('data-unsaved', 'true');

    // Once the edit is committed the draft matches the stored notes again, so Save greys back out.
    await user.click(save);
    await waitFor(() => {
      expect(save).toBeDisabled();
    });
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveAttribute('data-unsaved', 'false');
  });

  it.each([
    ['⌘', '{Meta>}{Enter}{/Meta}'],
    ['Ctrl', '{Control>}{Enter}{/Control}'],
  ])('saves notes on %s+Enter without leaving the field', async (_label, chord) => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Buy milk' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    const notes = screen.getByRole('textbox', { name: 'Notes' });
    await user.type(notes, 'Buy milk');
    await user.keyboard(chord);

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { notes: 'Buy milk' });
    });
    expect(notes).toHaveFocus();
  });

  it('leaves a bare Enter in the notes field to insert a newline', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    const notes = screen.getByRole('textbox', { name: 'Notes' });
    await user.type(notes, 'one{Enter}two');

    expect(notes).toHaveValue('one\ntwo');
    expect(mockUpdateItem).not.toHaveBeenCalled();
  });

  it('does not save notes that are unchanged', async () => {
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, notes: 'Existing' }]);
    await openDetails(user);

    const notes = screen.getByRole('textbox', { name: 'Notes' });
    expect(notes).toHaveValue('Existing');
    await user.click(notes);
    await user.tab();

    expect(mockUpdateItem).not.toHaveBeenCalled();
  });

  it('hides the Due, Repeat and Priority chips on a non-task row but keeps Notes', async () => {
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, item_type: 'unclassified' }]);
    await openDetails(user);
    expect(screen.queryByRole('button', { name: 'Due date' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Repeat' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Priority' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Notes' })).toBeInTheDocument();
  });

  it('keeps the detail panel and the subtask tree independent', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM, CHILD_ITEM]);
    // Expand subtasks, then open the detail: both are visible at once.
    await user.click(screen.getByRole('button', { name: /expand subtasks/i }));
    await openDetails(user);
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Subtasks' })).toBeInTheDocument();
  });
});

describe('TaskRow — a detail panel open on an unsaved row (ALF-199)', () => {
  it('keeps the panel open when the create that made the row reconciles', async () => {
    const user = userEvent.setup();
    // Hold the create open, so the new subtask is still an unreconciled temp id when its
    // detail panel opens. Resolving it swaps that id for the server's — the moment the panel
    // used to vanish, because the expansion store still held the temp id.
    let settleCreate: ((item: Item) => void) | undefined;
    mockCreateItem.mockReturnValue(
      new Promise<Item>((resolve) => {
        settleCreate = resolve;
      }),
    );
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /add subtask/i }));
    await user.type(screen.getByPlaceholderText(/add subtask/i), 'Fresh subtask{Enter}');
    await screen.findByText('Fresh subtask');

    await openMenuFor(user, 'Fresh subtask');
    await activateMenuItem(user, /open details/i);
    expect(within(rowFor('Fresh subtask')).getByTestId('task-detail-panel')).toBeInTheDocument();

    settleCreate?.({ ...CHILD_ITEM, id: 'saved-child', title: 'Fresh subtask' });
    // The entrance wrapper is the temp id's own tell, so its absence is the reconcile landing.
    await waitFor(() => {
      expect(entranceWrapperFor('Fresh subtask')).toBeNull();
    });

    expect(within(rowFor('Fresh subtask')).getByTestId('task-detail-panel')).toBeInTheDocument();
  });
});

describe('TaskRow — dismissing the detail panel (ALF-78)', () => {
  it('closes the detail panel when Escape is pressed', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
  });

  it('closes the detail panel on a pointer press outside the row', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);
    await user.click(document.body);
    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
  });

  it('keeps the detail panel open when clicking inside it', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    const panel = await openDetails(user);
    await user.click(within(panel).getByRole('textbox', { name: 'Notes' }));
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
  });

  it('keeps the detail panel open when clicking elsewhere on the same row', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);
    // The title lives in the row body, outside the panel but inside the row — not a dismiss.
    await user.click(screen.getByText('Write tests'));
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
  });

  it('lets an open picker popover consume Escape without closing the panel', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Priority' }));
    await screen.findByRole('menuitem', { name: 'High' });
    // First Escape closes the picker menu; the panel stays open.
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('menuitem', { name: 'High' })).not.toBeInTheDocument();
    });
    // A second Escape (no popover open) now closes the panel.
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
  });

  it('does not close the panel when a picker option is clicked', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, priority: 'high' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Priority' }));
    await user.click(await screen.findByRole('menuitem', { name: 'High' }));

    // Selecting auto-saves and closes the menu, but the detail panel remains open.
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
  });
});

describe('TaskRow — notes survive dismissing the detail panel (ALF-126)', () => {
  it('saves in-progress notes when a pointer press outside the row closes the panel', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Buy milk' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'Buy milk');
    // The dismiss unmounts the panel before the textarea can blur, so an onBlur-only
    // auto-save would drop the text.
    await user.click(document.body);

    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { notes: 'Buy milk' });
    });
  });

  it('saves in-progress notes when Escape closes the panel', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Buy milk' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'Buy milk');
    await user.keyboard('{Escape}');

    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { notes: 'Buy milk' });
    });
  });

  it('saves in-progress notes when the ⋯ menu toggles the panel closed', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Buy milk' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'Buy milk');
    // The same "Open details" entry toggles the panel closed.
    const [moreActions] = screen.getAllByRole('button', { name: /more actions/i });
    if (!moreActions) throw new Error('no "More actions" button found');
    await user.click(moreActions);
    await screen.findByRole('menu');
    await activateMenuItem(user, /open details/i);

    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { notes: 'Buy milk' });
    });
  });

  it('clears emptied notes when the dismiss closes the panel', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: null });
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, notes: 'Existing' }]);
    await openDetails(user);

    await user.clear(screen.getByRole('textbox', { name: 'Notes' }));
    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { notes: null });
    });
  });

  it('saves nothing when the panel is dismissed with the notes untouched', async () => {
    const user = userEvent.setup();
    renderTasks([{ ...BASE_ITEM, notes: 'Existing' }]);
    await openDetails(user);

    await user.click(screen.getByRole('textbox', { name: 'Notes' }));
    await user.keyboard('{Escape}');

    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
    expect(mockUpdateItem).not.toHaveBeenCalled();
  });

  it('saves the notes only once when the blur auto-save already ran', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Buy milk' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'Buy milk');
    // Tab out first: the blur auto-save commits, and the store's optimistic patch re-seeds
    // the draft — so the later dismiss has nothing left to save.
    await user.tab();
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledTimes(1);
    });
    await user.keyboard('{Escape}');

    expect(mockUpdateItem).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// ALF-128 — the detail panel and the add-subtask entry are mutually exclusive on a row.
// Both render between the row body and its subtask list, so showing them together buries the
// entry field under the panel. Opening either closes the other. Only the SAME row is affected:
// another row's open panel is already dismissed by the outside pointer press (ALF-78).
// ---------------------------------------------------------------------------

describe('TaskRow — detail panel vs add-subtask entry (ALF-128)', () => {
  it('closes the detail panel when the "+" opens the add-subtask entry', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.click(screen.getByRole('button', { name: 'Add subtask' }));

    expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();
    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
  });

  it('closes the detail panel when the ⋯ menu opens the add-subtask entry', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    // The menu is a portaled layer, so opening it is not an outside press — the panel is
    // still open when "Add subtask" is chosen.
    await openMenuFor(user, 'Write tests');
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
    await activateMenuItem(user, /^add subtask$/i);

    expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();
    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
  });

  it('closes the add-subtask entry when "Open details" reveals the panel', async () => {
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await user.click(screen.getByRole('button', { name: 'Add subtask' }));
    expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();

    await openDetails(user);

    // The other direction needs no code of its own: the entry field lives only as long as it
    // holds focus (CaptureBox autofocuses and dismisses on focus leaving its form), so reaching
    // for the ⋯ menu already closes it. This pins the invariant so a change to that lifetime
    // can't quietly let both surfaces sit open at once.
    //
    // The field is animating out (ALF-66) — still mounted but aria-hidden — so query by role,
    // which excludes the closing region: the panel's Notes box is the row's only live input.
    const inputs = within(rowFor('Write tests')).getAllByRole('textbox');
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toHaveAccessibleName('Notes');
  });

  it('saves in-progress notes when the add-subtask entry closes the panel', async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, notes: 'Buy milk' });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);
    await openDetails(user);

    await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'Buy milk');
    await user.click(screen.getByRole('button', { name: 'Add subtask' }));

    expect(screen.queryByTestId('task-detail-panel')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { notes: 'Buy milk' });
    });
  });
});

// ---------------------------------------------------------------------------
// ALF-127 — a pointer press anywhere outside the add-subtask entry dismisses it,
// discarding whatever was typed. The field already tears down as soon as it loses
// focus (CaptureBox autofocuses and dismisses on blur — see the ALF-128 comment
// above), so any outside press already closes it; this pins that behaviour
// explicitly against a genuine outside click, rather than only the
// editor-mutual-exclusion and Escape paths already covered elsewhere.
// ---------------------------------------------------------------------------

describe('TaskRow — dismissing the add-subtask entry on an outside click (ALF-127)', () => {
  // Reduced motion so the field unmounts the instant it dismisses, instead of lingering
  // mid-exit-animation (ALF-66) — the animation lifecycle isn't this test's concern.
  it('closes the entry field when a pointer press lands outside it', async () => {
    mockReducedMotion(true);
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /add subtask/i }));
    expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();

    await user.click(document.body);

    expect(screen.queryByPlaceholderText(/add subtask/i)).not.toBeInTheDocument();
  });

  it('discards unsaved text instead of creating a subtask', async () => {
    mockReducedMotion(true);
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /add subtask/i }));
    await user.type(screen.getByPlaceholderText(/add subtask/i), 'Half-typed subtask');

    await user.click(document.body);

    expect(mockCreateItem).not.toHaveBeenCalled();
    expect(screen.queryByText('Half-typed subtask')).not.toBeInTheDocument();
  });

  it('keeps the entry open when the click lands inside it', async () => {
    mockReducedMotion(true);
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /add subtask/i }));
    await user.click(screen.getByPlaceholderText(/add subtask/i));

    expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();
  });

  it('closes on an outside press even after the field already lost focus without dismissing', async () => {
    // CaptureBox stays open and un-focused after a touch submit (ALF-98): the tap blurs the
    // input with a null relatedTarget before the pointer-press guard lets the submit land, so
    // nothing in the field holds focus afterward — yet the entry is still open, ready for the
    // next subtask. A dismiss that only listens for blur can never fire again from here; this
    // pins that a plain outside press still closes it regardless.
    mockReducedMotion(true);
    mockCreateItem.mockResolvedValue({ id: 'new-subtask', title: 'Subtask' } as Awaited<
      ReturnType<typeof apiClient.createItem>
    >);
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    await user.click(screen.getByRole('button', { name: /add subtask/i }));
    const field = screen.getByPlaceholderText(/add subtask/i);
    await user.type(field, 'Subtask');

    const addButton = screen.getByRole('button', { name: /^add$/i });
    const form = addButton.closest('form');
    if (!form) throw new Error('compact capture form not found');
    fireEvent.pointerDown(addButton);
    // A real .blur() (not a bare fireEvent.blur) so jsdom's own activeElement tracking moves
    // off the field too — the pointer-press guard skips the dismiss regardless of where focus
    // lands, matching the touch tap that never gives the Add button focus either.
    field.blur();
    fireEvent.submit(form);

    await waitFor(() => {
      expect(mockCreateItem).toHaveBeenCalled();
    });
    // Still open, and focus has landed nowhere inside it.
    expect(screen.getByPlaceholderText(/add subtask/i)).toBeInTheDocument();
    expect(document.activeElement).not.toBe(screen.getByPlaceholderText(/add subtask/i));

    await user.click(document.body);

    expect(screen.queryByPlaceholderText(/add subtask/i)).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// ALF-191 — the ⋯ menu's per-type label submenus: an Inbox row can be made
// dispatch-ready without opening the detail panel.
// ---------------------------------------------------------------------------

describe('TaskRow — the ⋯ menu label group (ALF-191)', () => {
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
    name: 'Inbox triage',
    notes: null,
    ref_number: 140,
    ref: 'ALF-140',
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    created_at: '2025-01-01T00:00:00Z',
  };
  /** An epic in a project the row is NOT pointed at — it must never reach the submenu. */
  const OTHER_EPIC: Epic = { ...EPIC, id: 'e2', project_id: 'p2', name: 'Other work' };
  const seeds = { folders: [FOLDER, ARCHIVE], projects: [PROJECT], epics: [EPIC, OTHER_EPIC] };

  const CODE_ROOT: Item = { ...BASE_ITEM, item_type: 'code' };

  describe('which submenus a row carries', () => {
    it('a task root in the Inbox: Due date, Priority and Folder — no Project or Epic', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Due date…' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Priority…' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Folder…' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Project…' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /^epic/i })).not.toBeInTheDocument();
      // ALF-253: Classify as… sits ALONGSIDE the label group in the Inbox, not in its place.
      expect(screen.getByRole('menuitem', { name: 'Classify as…' })).toBeInTheDocument();
    });

    it('a task SUBTASK: Due date and Priority, but no Folder, and no Classify as…', async () => {
      // A subtask's residency travels with its root, so it has no folder of its own to label —
      // and no type of its own to change (canChangeType is root-only, ALF-253).
      const user = userEvent.setup();
      renderTasks([BASE_ITEM, CHILD_ITEM], seeds);
      await expandRow(user, 'Write tests');
      await openMenuFor(user, 'Write unit tests');

      expect(screen.getByRole('menuitem', { name: 'Due date…' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Priority…' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Folder…' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
    });

    it('a DISPATCHED task: Move to… owns the folder, no Folder submenu, and no Classify as…', async () => {
      // ALF-253: once a row has left the Inbox its type is settled — Classify as… is Inbox-only.
      const user = userEvent.setup();
      renderTasks([FILED_ITEM], ARCHIVE_VIEW);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Due date…' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Move to…' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Folder…' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
    });

    it('a task in the Completed view: no Folder submenu whatever its residency', async () => {
      // There the row's context label owns "where this lives" and the folder chip stays off, so
      // a folder written from here would land nowhere visible.
      const user = userEvent.setup();
      renderTasks([COMPLETED_ITEM], { ...COMPLETED, folders: [FOLDER] });
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.queryByRole('menuitem', { name: 'Folder…' })).not.toBeInTheDocument();
      // History, not Inbox — ALF-253's isInboxRow gate keeps Classify as… off it too.
      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
    });

    it('a childless code root: Project and Epic — no task fields', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_ROOT], seeds);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Project…' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: /^epic/i })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Due date…' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Priority…' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Folder…' })).not.toBeInTheDocument();
      // ALF-253: Classify as… sits ALONGSIDE the label group in the Inbox, not in its place.
      expect(screen.getByRole('menuitem', { name: 'Classify as…' })).toBeInTheDocument();
    });

    it('a code root WITH children: Project but no Epic, and no Classify as… (the shape gate)', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_ROOT, { ...CHILD_ITEM, item_type: 'code' }], seeds);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Project…' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /^epic/i })).not.toBeInTheDocument();
      // A parent's flip is the one enforce_subtask_shape can't catch — canChangeType forbids it.
      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
    });

    it('a code CHILD: neither Project nor Epic (it inherits its parent-turned-epic), no Classify as…', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_ROOT, { ...CHILD_ITEM, item_type: 'code' }], seeds);
      await expandRow(user, 'Write tests');
      await openMenuFor(user, 'Write unit tests');

      expect(screen.queryByRole('menuitem', { name: 'Project…' })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /^epic/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Classify as…' })).not.toBeInTheDocument();
    });

    it('an unclassified row: none of the five — it carries Classify as… instead', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], seeds);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Classify as…' })).toBeInTheDocument();
      for (const name of ['Due date…', 'Priority…', 'Folder…', 'Project…']) {
        expect(screen.queryByRole('menuitem', { name })).not.toBeInTheDocument();
      }
      expect(screen.queryByRole('menuitem', { name: /^epic/i })).not.toBeInTheDocument();
    });

    it('a row still saving (a temp id): none of the five, and no Classify as… either', async () => {
      // A PATCH keyed by a temp id 400s and rolls back, leaving a bare failure toast after a
      // pick that looked fine — so the entries wait out the reconcile.
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, id: tempId() }], seeds);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(menuEntryNames()).toEqual(['Open details', 'Add subtask', 'Dispatch', 'Delete']);
    });

    it('renders the label group at every breakpoint (not md:hidden)', async () => {
      // jsdom ignores media queries, so an accidental breakpoint gate would render identically
      // here — the class itself is the assertion (the twin of the Add-subtask item's).
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      expect(screen.getByRole('menuitem', { name: 'Due date…' })).not.toHaveClass('md:hidden');
      expect(screen.getByRole('menuitem', { name: 'Priority…' })).not.toHaveClass('md:hidden');
      expect(screen.getByRole('menuitem', { name: 'Folder…' })).not.toHaveClass('md:hidden');
    });
  });

  describe('Due date', () => {
    it('offers the three presets and Custom…, but no clear entry until a date is set', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');

      expect(screen.getByRole('menuitem', { name: 'Tomorrow' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Next week' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Custom…' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'No due date' })).not.toBeInTheDocument();
    });

    it.each([
      ['Today', 0, 0],
      ['Tomorrow', 1, 1],
      ['Next week', 2, 7],
    ])('persists the %s preset as that exact calendar date', async (_label, steps, offset) => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, due_date: addDays(todayISODate(), offset) });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');
      await pickSubmenuOption(user, steps);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          due_date: addDays(todayISODate(), offset),
        });
      });
    });

    it('ticks the matching preset for a row whose due_date is a full timestamptz', async () => {
      // `due_date` is a `timestamptz`, so a reconciled row carries `…T00:00:00+00:00`. Compared
      // raw, no preset would ever tick — every date-only fixture in this file hides that.
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: `${todayISODate()}T00:00:00+00:00` }], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');

      expect(screen.getByRole('menuitem', { name: 'Today' }).querySelector('svg')).not.toBeNull();
      expect(screen.getByRole('menuitem', { name: 'Tomorrow' }).querySelector('svg')).toBeNull();
    });

    it('offers No due date once a date is set, and clears the recurrence with it', async () => {
      // Clearing routes through the clear path, not `onSelectDueDate(null)`: a recurrence rule
      // has nowhere to anchor without a due date.
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, due_date: null, recurrence: null });
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31', recurrence: 'FREQ=DAILY' }], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');
      // Today · Tomorrow · Next week · No due date · Custom…
      await pickSubmenuOption(user, 3);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: null, recurrence: null });
      });
    });

    it('Custom… closes the menu and opens the calendar, which persists a picked day', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, due_date: '2026-07-15' });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');
      await pickSubmenuOption(user, 3);

      // The menu is gone; the calendar took its place, anchored to the same ⋯ button.
      await waitFor(() => {
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      });
      const calendar = await screen.findByRole('button', { name: /july 15, 2026/i });
      await user.click(calendar);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: '2026-07-15' });
      });
    });

    it('Custom… opens the same picker, with its time row', async () => {
      mockUpdateItem.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31', due_time: '15:00:00' }], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');
      // Today · Tomorrow · Next week · No due date · Custom…
      await pickSubmenuOption(user, 4);

      expect(await screen.findByLabelText('Due time')).toHaveValue('15:00');
      await user.click(screen.getByRole('button', { name: 'Clear time' }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_time: null });
      });
    });

    it('a preset moves the date and keeps the time', async () => {
      mockUpdateItem.mockResolvedValue(BASE_ITEM);
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31', due_time: '15:00:00' }], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');
      await pickSubmenuOption(user, 1);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          due_date: addDays(todayISODate(), 1),
        });
      });
    });

    it('the calendar’s Clear clears the date', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, due_date: null });
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, due_date: '2099-12-31' }], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');
      // Today · Tomorrow · Next week · No due date · Custom…
      await pickSubmenuOption(user, 4);
      // "Today" is in the calendar footer too, so scope the query to the popover.
      const clear = await screen.findByRole('button', { name: 'Clear' });
      await user.click(clear);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: null });
      });
    });

    it('Escape dismisses the calendar without a write', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      await openLabelSubmenu(user, /^due date/i, 'Today');
      await pickSubmenuOption(user, 3);
      await screen.findByRole('button', { name: /previous month/i });

      await user.keyboard('[Escape]');

      await waitFor(() => {
        expect(screen.queryByRole('button', { name: /previous month/i })).not.toBeInTheDocument();
      });
      expect(mockUpdateItem).not.toHaveBeenCalled();
    });
  });

  describe('Priority', () => {
    it('offers No priority plus the three levels, ticking the current one', async () => {
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, priority: 'medium' }], seeds);
      await openLabelSubmenu(user, /^priority/i, 'No priority');

      expect(screen.getByRole('menuitem', { name: 'High' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Low' })).toBeInTheDocument();
      expect(
        screen.getByRole('menuitem', { name: 'Medium' }).querySelector('svg.text-accent-teal'),
      ).not.toBeNull();
    });

    it('writes the picked level', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, priority: 'high' });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      await openLabelSubmenu(user, /^priority/i, 'No priority');
      await pickSubmenuOption(user, 1);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { priority: 'high' });
      });
    });

    it('clears the level through No priority', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, priority: null });
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, priority: 'high' }], seeds);
      await openLabelSubmenu(user, /^priority/i, 'No priority');
      await pickSubmenuOption(user, 0);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { priority: null });
      });
    });
  });

  describe('Folder', () => {
    it('lists the folders plus No folder, and labels without moving the row', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, folder_id: FOLDER.id });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      await openLabelSubmenu(user, /^folder/i, 'No folder');
      expect(screen.getByRole('menuitem', { name: 'Work' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Archive' })).toBeInTheDocument();
      await pickSubmenuOption(user, 1);

      // `folder_id` alone — no `dispatched_at`, so the row stays in the Inbox with a label on it.
      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { folder_id: FOLDER.id });
      });
      expect(screen.getByLabelText('Folder: Work')).toBeInTheDocument();
    });

    it('flips the dispatch-ready pip on, and Dispatch with it', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, folder_id: FOLDER.id });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);

      // Before: not ready, and Dispatch says why.
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      expect(screen.getByRole('menuitem', { name: /^dispatch$/i })).toHaveAttribute(
        'title',
        'Not ready — needs a folder',
      );
      await user.keyboard('[Escape]');

      await openLabelSubmenu(user, /^folder/i, 'No folder');
      await pickSubmenuOption(user, 1);

      await screen.findByLabelText(DISPATCH_READY_LABEL);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');
      expect(screen.getByRole('menuitem', { name: /^dispatch$/i })).not.toHaveAttribute(
        'data-disabled',
      );
    });

    it('ticks the current folder', async () => {
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, folder_id: FOLDER.id }], seeds);
      await openLabelSubmenu(user, /^folder/i, 'No folder');

      expect(
        screen.getByRole('menuitem', { name: 'Work' }).querySelector('svg.text-accent-teal'),
      ).not.toBeNull();
    });
  });

  describe('Project and Epic', () => {
    it('lists the projects by name and key, writing the pick', async () => {
      mockUpdateItem.mockResolvedValue({ ...CODE_ROOT, intended_project_id: PROJECT.id });
      const user = userEvent.setup();
      renderTasks([CODE_ROOT], seeds);
      await openLabelSubmenu(user, /^project/i, 'No project');
      expect(screen.getByRole('menuitem', { name: 'Alfred ALF' })).toBeInTheDocument();
      await pickSubmenuOption(user, 1);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', {
          intended_project_id: PROJECT.id,
          intended_epic_id: null,
        });
      });
    });

    it('disables Epic until a project is set, with the hint visible as well as in title', async () => {
      // A disabled sub-trigger is `pointer-events-none`, so its tooltip can never be hovered
      // into view — and on touch there is none at all. The hint has to be readable as text.
      const user = userEvent.setup();
      renderTasks([CODE_ROOT], seeds);
      await user.click(screen.getByRole('button', { name: /more actions/i }));
      await screen.findByRole('menu');

      const epic = screen.getByRole('menuitem', { name: /^epic/i });
      expect(epic).toHaveAttribute('data-disabled');
      expect(epic).toHaveAttribute('title', 'Pick a project first');
      expect(epic).toHaveTextContent('Pick a project first');
    });

    it('lists only the selected project’s epics once one is set', async () => {
      const user = userEvent.setup();
      renderTasks([{ ...CODE_ROOT, intended_project_id: PROJECT.id }], seeds);
      await openLabelSubmenu(user, /^epic/i, 'No epic');

      expect(screen.getByRole('menuitem', { name: 'Inbox triage ALF-140' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /other work/i })).not.toBeInTheDocument();
    });

    it('never lists an archived epic of the selected project', async () => {
      const ARCHIVED_EPIC: Epic = {
        ...EPIC,
        id: 'e3',
        name: 'Retired work',
        ref_number: 141,
        ref: 'ALF-141',
        archived_at: '2025-06-01T00:00:00Z',
      };
      const user = userEvent.setup();
      renderTasks([{ ...CODE_ROOT, intended_project_id: PROJECT.id }], {
        ...seeds,
        epics: [EPIC, OTHER_EPIC, ARCHIVED_EPIC],
      });
      await openLabelSubmenu(user, /^epic/i, 'No epic');

      expect(screen.getByRole('menuitem', { name: 'Inbox triage ALF-140' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /retired work/i })).not.toBeInTheDocument();
    });

    it('leads with the current epic, ahead of “No epic” and its siblings', async () => {
      const LATER_EPIC: Epic = {
        ...EPIC,
        id: 'e5',
        name: 'Later work',
        ref_number: 150,
        ref: 'ALF-150',
      };
      const user = userEvent.setup();
      renderTasks(
        [{ ...CODE_ROOT, intended_project_id: PROJECT.id, intended_epic_id: LATER_EPIC.id }],
        { ...seeds, epics: [EPIC, LATER_EPIC] },
      );
      await openLabelSubmenu(user, /^epic/i, 'No epic');

      const names = screen
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
        .filter((text) => ['Later workALF-150', 'No epic', 'Inbox triageALF-140'].includes(text));
      expect(names).toEqual(['Later workALF-150', 'No epic', 'Inbox triageALF-140']);
    });

    it('writes the picked epic, ticking the current one', async () => {
      mockUpdateItem.mockResolvedValue({
        ...CODE_ROOT,
        intended_project_id: PROJECT.id,
        intended_epic_id: EPIC.id,
      });
      const user = userEvent.setup();
      renderTasks([{ ...CODE_ROOT, intended_project_id: PROJECT.id }], seeds);
      await openLabelSubmenu(user, /^epic/i, 'No epic');
      expect(
        screen.getByRole('menuitem', { name: 'No epic' }).querySelector('svg.text-accent-teal'),
      ).not.toBeNull();
      await pickSubmenuOption(user, 1);

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { intended_epic_id: EPIC.id });
      });
    });

    it('resets Epic to “No epic” when the project changes', async () => {
      // `setIntendedProject` sends both fields in one PATCH (the DB trigger does the same), so a
      // row can never hold an epic from the wrong project.
      mockUpdateItem.mockResolvedValue({
        ...CODE_ROOT,
        intended_project_id: PROJECT.id,
        intended_epic_id: null,
      });
      const user = userEvent.setup();
      renderTasks([{ ...CODE_ROOT, intended_project_id: 'p2', intended_epic_id: OTHER_EPIC.id }], {
        ...seeds,
        projects: [PROJECT, { ...PROJECT, id: 'p2', name: 'Realplay', key: 'RPL' }],
      });
      await openLabelSubmenu(user, /^project/i, 'No project');
      await pickSubmenuOption(user, 1);

      await screen.findByRole('button', { name: /more actions/i });
      await openLabelSubmenu(user, /^epic/i, 'No epic');
      expect(
        screen.getByRole('menuitem', { name: 'No epic' }).querySelector('svg.text-accent-teal'),
      ).not.toBeNull();
    });
  });
});

// ---------------------------------------------------------------------------
// ALF-170 — the label chips (folder / project / epic), editable on BOTH surfaces
// ---------------------------------------------------------------------------

describe('TaskRow — label chips & per-type detail fields (ALF-170)', () => {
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
  const PROJECT_2: Project = { ...PROJECT, id: 'p2', name: 'Realplay', key: 'RPL' };
  const EPIC: Epic = {
    id: 'e1',
    project_id: 'p1',
    name: 'Inbox triage',
    notes: null,
    ref_number: 104,
    ref: 'ALF-104',
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    created_at: '2025-01-01T00:00:00Z',
  };
  const EPIC_2: Epic = {
    ...EPIC,
    id: 'e2',
    name: 'LLM processing',
    ref_number: 158,
    ref: 'ALF-158',
  };
  const CODE_WITH_HINTS: Item = {
    ...BASE_ITEM,
    id: 'code-1',
    title: 'Snooze an item',
    item_type: 'code',
    intended_project_id: 'p1',
    intended_epic_id: 'e1',
  };
  const seeds = { projects: [PROJECT, PROJECT_2], epics: [EPIC, EPIC_2], folders: [FOLDER] };

  describe('the detail panel shows the per-type field set', () => {
    it('a task: Due · Repeat · Priority · Folder — no Project, no Epic, no Type', async () => {
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      const panel = await openDetails(user);

      expect(within(panel).getByRole('button', { name: 'Due date' })).toBeInTheDocument();
      expect(within(panel).getByRole('button', { name: 'Repeat' })).toBeInTheDocument();
      expect(within(panel).getByRole('button', { name: 'Priority' })).toBeInTheDocument();
      expect(within(panel).getByRole('button', { name: 'Folder' })).toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Project' })).not.toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Epic' })).not.toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: /type/i })).not.toBeInTheDocument();
    });

    it('a code item: Project · Epic — no task fields, no Type', async () => {
      const user = userEvent.setup();
      renderTasks([CODE_WITH_HINTS], seeds);
      const panel = await openDetails(user);

      expect(within(panel).getByRole('button', { name: 'Project' })).toBeInTheDocument();
      expect(within(panel).getByRole('button', { name: 'Epic' })).toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Due date' })).not.toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Repeat' })).not.toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Priority' })).not.toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Folder' })).not.toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: /type/i })).not.toBeInTheDocument();
    });

    it('an unclassified row: no chip row at all — just Notes, as today', async () => {
      const user = userEvent.setup();
      renderTasks([UNCLASSIFIED_ITEM], seeds);
      const panel = await openDetails(user);

      expect(within(panel).getByRole('textbox', { name: 'Notes' })).toBeInTheDocument();
      // The only buttons in the panel are the Notes Save button — no field chips.
      const buttons = within(panel).getAllByRole('button');
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toHaveAccessibleName('Save notes');
    });
  });

  describe('setting a folder from the panel labels without moving (S4)', () => {
    it('persists through setFolder and keeps the row in the Inbox, chip now on the row', async () => {
      mockUpdateItem.mockResolvedValue({
        ...BASE_ITEM,
        folder_id: 'folder-1',
        dispatched_at: null,
      });
      const user = userEvent.setup();
      renderTasks([BASE_ITEM], seeds);
      const panel = await openDetails(user);

      await user.click(within(panel).getByRole('button', { name: 'Folder' }));
      await user.click(await screen.findByRole('button', { name: 'Work' }));

      // folder_id alone — no residency field, so the row stays in the Inbox view…
      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { folder_id: 'folder-1' });
      });
      expect(screen.getByText('Write tests')).toBeInTheDocument();
      // …and the row now wears the folder chip.
      expect(
        within(rowFor('Write tests')).getByRole('button', { name: 'Folder: Work' }),
      ).toBeInTheDocument();
    });

    it("offers 'No folder' while undispatched and omits it on a dispatched row", async () => {
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, folder_id: 'folder-1', dispatched_at: DISPATCHED_AT }], {
        ...seeds,
        scope: { type: 'folder', folderId: 'folder-1' },
      });
      const panel = await openDetails(user);

      await user.click(within(panel).getByRole('button', { name: 'Folder' }));
      await screen.findByRole('button', { name: 'Work' });
      expect(screen.queryByRole('button', { name: 'No folder' })).not.toBeInTheDocument();
    });
  });

  describe('the code hints from the panel (S5)', () => {
    it('changing the project clears the epic in the same PATCH', async () => {
      mockUpdateItem.mockResolvedValue({
        ...CODE_WITH_HINTS,
        intended_project_id: 'p2',
        intended_epic_id: null,
      });
      const user = userEvent.setup();
      renderTasks([CODE_WITH_HINTS], seeds);
      const panel = await openDetails(user);

      await user.click(within(panel).getByRole('button', { name: 'Project' }));
      await user.click(await screen.findByRole('button', { name: /Realplay/ }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('code-1', {
          intended_project_id: 'p2',
          intended_epic_id: null,
        });
      });
    });

    it('picking an epic persists intended_epic_id alone', async () => {
      mockUpdateItem.mockResolvedValue({ ...CODE_WITH_HINTS, intended_epic_id: 'e2' });
      const user = userEvent.setup();
      renderTasks([CODE_WITH_HINTS], seeds);
      const panel = await openDetails(user);

      await user.click(within(panel).getByRole('button', { name: 'Epic' }));
      await user.click(await screen.findByRole('button', { name: /LLM processing/ }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('code-1', { intended_epic_id: 'e2' });
      });
    });
  });

  describe('the row chips are editable where they render (S7)', () => {
    it('the folder chip renders only on an undispatched row carrying a folder', () => {
      renderTasks([{ ...BASE_ITEM, folder_id: 'folder-1', dispatched_at: null }], seeds);
      expect(
        within(rowFor('Write tests')).getByRole('button', { name: 'Folder: Work' }),
      ).toBeInTheDocument();
    });

    it('no folder chip on a dispatched row (a folder view would restate the view)', () => {
      renderTasks([{ ...BASE_ITEM, folder_id: 'folder-1', dispatched_at: DISPATCHED_AT }], {
        ...seeds,
        scope: { type: 'folder', folderId: 'folder-1' },
      });
      expect(screen.queryByRole('button', { name: /folder: work/i })).not.toBeInTheDocument();
    });

    it('nothing renders for an unset field — no folder, project or epic chip', () => {
      renderTasks([BASE_ITEM], seeds);
      const row = rowFor('Write tests');
      expect(within(row).queryByRole('button', { name: /folder:/i })).not.toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /project:/i })).not.toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /epic:/i })).not.toBeInTheDocument();
    });

    it('the row folder chip opens its picker and persists through the same store action', async () => {
      mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, folder_id: 'folder-1' });
      const user = userEvent.setup();
      renderTasks([{ ...BASE_ITEM, folder_id: 'folder-1', dispatched_at: null }], seeds);

      await user.click(screen.getByRole('button', { name: 'Folder: Work' }));
      await user.click(await screen.findByRole('button', { name: 'No folder' }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { folder_id: null });
      });
    });

    it('the row project chip is clickable and clears the epic when the project changes', async () => {
      mockUpdateItem.mockResolvedValue({
        ...CODE_WITH_HINTS,
        intended_project_id: 'p2',
        intended_epic_id: null,
      });
      const user = userEvent.setup();
      renderTasks([CODE_WITH_HINTS], seeds);

      await user.click(screen.getByRole('button', { name: 'Project: ALF' }));
      await user.click(await screen.findByRole('button', { name: /Realplay/ }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('code-1', {
          intended_project_id: 'p2',
          intended_epic_id: null,
        });
      });
    });

    it('the row epic chip shows the ref beside the project chip and persists a pick', async () => {
      mockUpdateItem.mockResolvedValue({ ...CODE_WITH_HINTS, intended_epic_id: 'e2' });
      const user = userEvent.setup();
      renderTasks([CODE_WITH_HINTS], seeds);
      const row = rowFor('Snooze an item');

      expect(within(row).getByRole('button', { name: 'Project: ALF' })).toBeInTheDocument();
      await user.click(within(row).getByRole('button', { name: 'Epic: ALF-104' }));
      await user.click(await screen.findByRole('button', { name: /LLM processing/ }));

      await waitFor(() => {
        expect(mockUpdateItem).toHaveBeenCalledWith('code-1', { intended_epic_id: 'e2' });
      });
    });
  });
});

/**
 * ALF-180 — the provenance mark: one glyph per Inbox row saying where its labels came from.
 * Read-only chrome derived from `classified_at` + `classified_provider`; nothing here mutates.
 */
describe('provenance mark', () => {
  const CLASSIFIED_AT = '2026-07-20T08:00:00Z';
  /** The classifier wrote a verdict on this row. */
  const MODEL_ITEM: Item = {
    ...BASE_ITEM,
    classified_at: CLASSIFIED_AT,
    classified_provider: 'anthropic',
  };
  /** The claim trigger stamped this row when a human edited a label first — no provider. */
  const CLAIMED_ITEM: Item = { ...BASE_ITEM, classified_at: CLASSIFIED_AT };

  const MODEL_MARK = 'Labelled by the classifier';
  const CLAIMED_MARK = 'Labelled by you';
  const UNJUDGED_MARK = 'Not yet classified';

  /** Any of the three marks, for the "no mark at all" assertions. */
  const ANY_MARK = new RegExp(`${MODEL_MARK}|${CLAIMED_MARK}|${UNJUDGED_MARK}`);

  describe('the three states', () => {
    it('marks a row the classifier judged', () => {
      renderTasks([MODEL_ITEM]);

      expect(screen.getByRole('img', { name: MODEL_MARK })).toBeInTheDocument();
    });

    it('marks a row a human edit claimed', () => {
      renderTasks([CLAIMED_ITEM]);

      expect(screen.getByRole('img', { name: CLAIMED_MARK })).toBeInTheDocument();
    });

    it('marks a row nothing has judged', () => {
      renderTasks([BASE_ITEM]);

      expect(screen.getByRole('img', { name: UNJUDGED_MARK })).toBeInTheDocument();
    });

    // The frontend never mirrors the sweeper's attempt ceiling: a row that burned its attempts
    // keeps the unjudged mark for good, and "not judged" stays true of it.
    it('keeps the unjudged mark on a row that exhausted its classify attempts', () => {
      renderTasks([{ ...BASE_ITEM, classify_attempts: 5 }]);

      expect(screen.getByRole('img', { name: UNJUDGED_MARK })).toBeInTheDocument();
    });
  });

  describe('the visibility gate — Inbox rows only', () => {
    it('shows on an undispatched top-level Inbox row', () => {
      renderTasks([MODEL_ITEM]);

      expect(screen.getByRole('img', { name: ANY_MARK })).toBeInTheDocument();
    });

    it('shows on an unclassified capture, which is a row like any other in the Inbox', () => {
      renderTasks([{ ...UNCLASSIFIED_ITEM, classified_at: CLASSIFIED_AT }]);

      expect(screen.getByRole('img', { name: CLAIMED_MARK })).toBeInTheDocument();
    });

    it('is absent on a dispatched row — once it is filed the question is settled', () => {
      renderTasks([{ ...MODEL_ITEM, folder_id: 'folder-1', dispatched_at: DISPATCHED_AT }], {
        folders: [FOLDER],
        scope: { type: 'folder', folderId: 'folder-1' },
      });

      expect(screen.queryByRole('img', { name: ANY_MARK })).not.toBeInTheDocument();
    });

    it('is absent on a subtask, which the sweeper never judges', async () => {
      const user = userEvent.setup();
      renderTasks([MODEL_ITEM, { ...CHILD_ITEM, classified_at: CLASSIFIED_AT }]);

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      const subtaskRow = rowFor('Write unit tests');
      expect(within(subtaskRow).queryByRole('img', { name: ANY_MARK })).not.toBeInTheDocument();
      // …while its Inbox parent still carries one, so this isn't just an absent fixture.
      expect(screen.getByRole('img', { name: MODEL_MARK })).toBeInTheDocument();
    });

    it('is absent in the Completed view, a history list rather than a queue', () => {
      renderTasks([{ ...MODEL_ITEM, status: 'completed' }], COMPLETED);

      expect(screen.queryByRole('img', { name: ANY_MARK })).not.toBeInTheDocument();
    });
  });

  describe('select mode', () => {
    it('renders the mark, still inert, inside the row button', async () => {
      const user = userEvent.setup();
      renderSelectableInbox([MODEL_ITEM]);

      await user.click(screen.getByRole('button', { name: 'Select' }));

      const mark = screen.getByRole('img', { name: MODEL_MARK });
      expect(mark.tagName).toBe('SPAN');
      // The row's own <button> is its only interactive element; the mark rides inside it.
      expect(mark.closest('button')).toHaveAttribute('aria-pressed');
    });
  });

  describe('placement — the two ways a mark can be silently lost', () => {
    // The ordinary row's title wraps, so an appended sibling glyph could be pushed onto a line
    // of its own. It lives INSIDE the title, glued to the last word by a non-breaking space.
    it('binds the mark to the wrapping title text on the ordinary row', () => {
      const title = 'A title long enough to wrap across more than one line in a narrow row';
      renderTasks([{ ...MODEL_ITEM, title }]);

      const titleElement = screen.getByText(title);
      expect(within(titleElement).getByRole('img', { name: MODEL_MARK })).toBeInTheDocument();
      // The nbsp is the mechanism: it removes the break opportunity before the glyph.
      expect(titleElement.textContent).toContain('\u00A0');
    });

    // The select-mode title is one clipped line, so a mark inside it would be eaten by the
    // ellipsis on exactly the titles long enough to truncate. It is the title's SIBLING.
    it('keeps the mark outside the truncating title in select mode', async () => {
      const title = 'A title long enough to be clipped by the ellipsis in the select-mode row';
      const user = userEvent.setup();
      renderSelectableInbox([{ ...MODEL_ITEM, title }]);

      await user.click(screen.getByRole('button', { name: 'Select' }));

      const titleElement = screen.getByText(title);
      expect(titleElement).toHaveClass('truncate');
      expect(within(titleElement).queryByRole('img', { name: MODEL_MARK })).not.toBeInTheDocument();
      expect(titleElement.nextElementSibling).toBe(screen.getByRole('img', { name: MODEL_MARK }));
    });
  });

  // Nothing was built for this: the claim happens in a database trigger, the PATCH route returns
  // the updated row, and the optimistic store upserts what comes back. Worth pinning precisely
  // because an optimistic-patch shortcut added later could quietly break it.
  it('flips an unjudged row to "Labelled by you" when the claiming PATCH reconciles', async () => {
    mockUpdateItem.mockResolvedValue({
      ...BASE_ITEM,
      title: 'Renamed by hand',
      classified_at: CLASSIFIED_AT,
      classified_provider: null,
    });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM]);

    expect(screen.getByRole('img', { name: UNJUDGED_MARK })).toBeInTheDocument();

    await user.dblClick(screen.getByText('Write tests'));
    await user.clear(screen.getByLabelText('Edit title'));
    await user.type(screen.getByLabelText('Edit title'), 'Renamed by hand{Enter}');

    expect(await screen.findByRole('img', { name: CLAIMED_MARK })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: UNJUDGED_MARK })).not.toBeInTheDocument();
  });

  it('leaves a classifier-marked row alone when the owner edits it', async () => {
    mockUpdateItem.mockResolvedValue({ ...MODEL_ITEM, title: 'Renamed by hand' });
    const user = userEvent.setup();
    renderTasks([MODEL_ITEM]);

    await user.dblClick(screen.getByText('Write tests'));
    await user.clear(screen.getByLabelText('Edit title'));
    await user.type(screen.getByLabelText('Edit title'), 'Renamed by hand{Enter}');

    expect(await screen.findByText('Renamed by hand')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: MODEL_MARK })).toBeInTheDocument();
  });
});

/**
 * ALF-178 — the dispatch-ready pip: the row's own verdict on whether Dispatch will send it,
 * derived per render from the SAME `dispatchReadiness` predicate the bulk bar and the store
 * action already call. Read-only chrome; nothing here mutates except the live-flip case at the
 * end, which exercises the one place a row's own edit changes the verdict.
 */
describe('dispatch-ready pip', () => {
  const PIP_NAME = 'Ready to dispatch';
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
    name: 'Inbox triage',
    notes: null,
    ref_number: 104,
    ref: 'ALF-104',
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    spec_markdown: null,
    refinement_pr_url: null,
    created_at: '2025-01-01T00:00:00Z',
  };

  describe('the readiness table', () => {
    it('marks a task with a folder', () => {
      renderTasks([{ ...BASE_ITEM, folder_id: FOLDER.id }], { folders: [FOLDER] });

      expect(screen.getByRole('img', { name: PIP_NAME })).toBeInTheDocument();
    });

    it('marks a childless code item with both hints', () => {
      renderTasks([{ ...CODE_ITEM, intended_project_id: 'p1', intended_epic_id: 'e1' }], {
        projects: [PROJECT],
        epics: [EPIC],
      });

      expect(screen.getByRole('img', { name: PIP_NAME })).toBeInTheDocument();
    });

    it('is absent from a task with no folder', () => {
      renderTasks([BASE_ITEM]);

      expect(screen.queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();
    });

    it('is absent from a code item missing either hint', () => {
      renderTasks([{ ...CODE_ITEM, intended_project_id: 'p1' }], { projects: [PROJECT] });

      expect(screen.queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();
    });

    it('is absent from a code item with children — it converts through its own row menu', async () => {
      const user = userEvent.setup();
      renderTasks(
        [
          { ...CODE_ITEM, intended_project_id: 'p1', intended_epic_id: 'e1' },
          { ...CHILD_ITEM, item_type: 'code' },
        ],
        { projects: [PROJECT], epics: [EPIC] },
      );

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      expect(screen.queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();
    });

    it('is absent from an unclassified row', () => {
      renderTasks([UNCLASSIFIED_ITEM]);

      expect(screen.queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();
    });

    it('is absent from a row still carrying a temp id, whatever else it has', () => {
      renderTasks([{ ...BASE_ITEM, id: tempId(), folder_id: FOLDER.id }], { folders: [FOLDER] });

      expect(screen.queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();
    });
  });

  describe('the gate — Inbox rows only (D3)', () => {
    // Each case carries fields that would otherwise read ready, so the assertion is about the
    // gate and not about the data.
    it('is absent on a dispatched row — a contradiction for one that has already gone', () => {
      renderTasks([{ ...BASE_ITEM, folder_id: FOLDER.id, dispatched_at: DISPATCHED_AT }], {
        folders: [FOLDER],
        scope: { type: 'folder', folderId: FOLDER.id },
      });

      expect(screen.queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();
    });

    it('is absent on a subtask — its residency travels with its root, not its own row', async () => {
      const user = userEvent.setup();
      renderTasks(
        [
          { ...BASE_ITEM, folder_id: FOLDER.id },
          { ...CHILD_ITEM, folder_id: FOLDER.id },
        ],
        { folders: [FOLDER] },
      );

      await user.click(screen.getByRole('button', { name: /expand subtasks/i }));

      const subtaskRow = rowFor('Write unit tests');
      expect(within(subtaskRow).queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();
      // …while its Inbox parent still carries the cue, so this isn't just an absent fixture.
      expect(screen.getByRole('img', { name: PIP_NAME })).toBeInTheDocument();
    });

    it('is absent in the Completed view, a history list rather than a queue', () => {
      renderTasks([COMPLETED_FOLDER_ITEM], COMPLETED);

      expect(screen.queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();
    });
  });

  describe('select mode', () => {
    it('renders the cue, still inert, inside the row button', async () => {
      const user = userEvent.setup();
      renderSelectableInbox([{ ...BASE_ITEM, folder_id: FOLDER.id }]);

      await user.click(screen.getByRole('button', { name: 'Select' }));

      const mark = screen.getByRole('img', { name: PIP_NAME });
      expect(mark.tagName).toBe('SPAN');
      // The row's own <button> is its only interactive element; the cue rides inside it.
      expect(mark.closest('button')).toHaveAttribute('aria-pressed');
    });
  });

  // Nothing was built for this: the row re-renders from the tasks store on every optimistic
  // patch, and the cue is re-derived during that render — no subscription, no poll.
  it("gains the cue once a folder is set through the row's own Folder chip and the store reconciles", async () => {
    mockUpdateItem.mockResolvedValue({ ...BASE_ITEM, folder_id: FOLDER.id, dispatched_at: null });
    const user = userEvent.setup();
    renderTasks([BASE_ITEM], { folders: [FOLDER] });

    expect(screen.queryByRole('img', { name: PIP_NAME })).not.toBeInTheDocument();

    const panel = await openDetails(user);
    await user.click(within(panel).getByRole('button', { name: 'Folder' }));
    await user.click(await screen.findByRole('button', { name: 'Work' }));

    expect(await screen.findByRole('img', { name: PIP_NAME })).toBeInTheDocument();
  });
});

const PLANNED_ITEM: Item = { ...BASE_ITEM, weekly_plan_id: 'plan-1' };

/**
 * ALF-195: the Week plan badge is provenance — an item a weekly review planned — so it is
 * unconditional on the planned row and survives every state the row passes through: the
 * classifier's labels, triage into a folder, completion, and select mode. Its `hasMeta` term and
 * its position in the cluster live in row-meta-cluster.test.tsx; the question here is which ROWS
 * carry it.
 */
describe('TaskRow — the Week plan badge (ALF-195)', () => {
  const BADGE = 'Week plan item';

  it('shows on a planned Inbox root of every type', () => {
    for (const itemType of ['task', 'code', 'unclassified'] as const) {
      const view = renderTasks([{ ...PLANNED_ITEM, item_type: itemType }]);
      expect(screen.getByLabelText(BADGE)).toBeInTheDocument();
      view.unmount();
    }
  });

  it('shows nothing on a row that came from no plan', () => {
    renderTasks([BASE_ITEM]);

    expect(screen.queryByLabelText(BADGE)).not.toBeInTheDocument();
  });

  it('shows nothing on a planned root’s children', async () => {
    const user = userEvent.setup();
    renderTasks([PLANNED_ITEM, { ...CHILD_ITEM, weekly_plan_id: 'plan-1' }]);

    await expandRow(user, 'Write tests');

    expect(within(rowFor('Write unit tests')).queryByLabelText(BADGE)).not.toBeInTheDocument();
    expect(within(rowFor('Write tests')).getByLabelText(BADGE)).toBeInTheDocument();
  });

  it('survives triage into a folder', () => {
    renderTasks([{ ...PLANNED_ITEM, folder_id: ARCHIVE.id, dispatched_at: DISPATCHED_AT }], {
      folders: [FOLDER, ARCHIVE],
      scope: { type: 'folder', folderId: ARCHIVE.id },
    });

    expect(screen.getByLabelText(BADGE)).toBeInTheDocument();
  });

  it('survives completion, in the Completed view', () => {
    renderTasks(
      [{ ...PLANNED_ITEM, status: 'completed', completed_at: '2025-01-02T10:00:00Z' }],
      COMPLETED,
    );

    expect(screen.getByLabelText(BADGE)).toBeInTheDocument();
  });

  it('shows in select mode, where the row is one button', async () => {
    const user = userEvent.setup();
    renderSelectableInbox([PLANNED_ITEM]);

    await user.click(screen.getByRole('button', { name: 'Select' }));

    const badge = screen.getByLabelText(BADGE);
    expect(badge).toBeInTheDocument();
    // Inert by construction: the select-mode row is a single <button> and a nested control
    // there would be invalid HTML.
    expect(badge.tagName).toBe('SPAN');
    expect(badge.closest('button')).toHaveAttribute('aria-pressed');
  });
});

/** A ticket a Claude session filed: what its Inbox row and details say about where it came from. */
describe('TaskRow — a ticket a Claude session filed', () => {
  const FILED_ITEM: Item = {
    ...BASE_ITEM,
    item_type: 'code',
    created_by_agent: true,
    source_session_id: 'session_01AbCd',
  };
  const BADGE = { name: 'Filed by a Claude session' };
  const LINK = { name: 'Filed by Claude session' };

  it('wears the badge in the Inbox, and in select mode', async () => {
    const user = userEvent.setup();
    renderSelectableInbox([FILED_ITEM]);
    expect(screen.getByRole('img', BADGE)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.getByRole('img', BADGE).closest('button')).toHaveAttribute('aria-pressed');
  });

  it('links its details to the filing session', async () => {
    const user = userEvent.setup();
    renderTasks([FILED_ITEM]);
    await openDetails(user);

    const link = screen.getByRole('link', LINK);
    expect(link).toHaveAttribute('href', 'https://claude.ai/code/session_01AbCd');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('has no link when the session reported no id, or when the owner captured it', async () => {
    const user = userEvent.setup();
    const view = renderTasks([{ ...FILED_ITEM, source_session_id: null }]);
    await openDetails(user);
    expect(screen.getByRole('img', BADGE)).toBeInTheDocument();
    expect(screen.queryByRole('link', LINK)).not.toBeInTheDocument();
    view.unmount();

    renderTasks([{ ...BASE_ITEM, item_type: 'code' }]);
    await openDetails(user);
    expect(screen.queryByRole('img', BADGE)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', LINK)).not.toBeInTheDocument();
  });
});

/**
 * ALF-196 — a classifier verdict landing on a row that is already on screen. The sweep Worker is
 * the one writer the owner did not press, so these pin the whole path: the realtime stream, the
 * store's patch, and the row's brief ring saying the labels just arrived.
 */
describe('a verdict landing live', () => {
  const CAPTURE: Item = { ...BASE_ITEM, id: 'i1', title: 'call the dentist' };
  /** The same row as the sweep leaves it: a task, filed to a folder, stamped with its judge. */
  const VERDICT: Item = {
    ...CAPTURE,
    item_type: 'task',
    priority: 'high',
    folder_id: FOLDER.id,
    classified_at: '2026-07-28T11:59:00Z',
    classified_provider: 'anthropic',
    classified_model: 'claude-haiku-4-5',
    classified_prompt_version: 1,
    classified_guess: { item_type: 'task', priority: 'high' },
  };

  const MODEL_MARK = 'Labelled by the classifier';
  const UNJUDGED_MARK = 'Not yet classified';

  /** Deliver one `items` UPDATE down the stream the store subscribes. */
  function emitVerdict(row: Item = VERDICT) {
    act(() => {
      mockRealtimeHandler?.({ new: row });
    });
  }

  it('flips the provenance mark and shows the labels the model chose', () => {
    renderTasks([{ ...CAPTURE, item_type: 'unclassified' }], { folders: [FOLDER] });
    expect(screen.getByRole('img', { name: UNJUDGED_MARK })).toBeInTheDocument();

    emitVerdict({ ...VERDICT, item_type: 'unclassified' });

    expect(screen.getByRole('img', { name: MODEL_MARK })).toBeInTheDocument();
    // The folder it guessed is a LABEL, not a move: the row is still in the Inbox, now wearing
    // the chip that says where it would land.
    expect(within(rowFor('call the dentist')).getByText(FOLDER.name)).toBeInTheDocument();
  });

  it('rings the row as the verdict lands, then lets the ring go', () => {
    jest.useFakeTimers();
    try {
      renderTasks([CAPTURE], { folders: [FOLDER] });
      expect(rowBody('call the dentist')).not.toHaveClass('ring-muted-foreground/50');

      emitVerdict();
      expect(rowBody('call the dentist')).toHaveClass('ring-muted-foreground/50');

      // Only the pending ones: the Comms store the providers mount keeps an interval running.
      act(() => {
        jest.runOnlyPendingTimers();
      });
      expect(rowBody('call the dentist')).not.toHaveClass('ring-muted-foreground/50');
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaves a row alone when the update carries no verdict', () => {
    // Every write to the table echoes down this stream — another tab's edit, a claim, a dispatch.
    // None of them is news, and none of them may hand this row a title older than the one it has.
    renderTasks([CAPTURE], { folders: [FOLDER] });

    emitVerdict({
      ...CAPTURE,
      title: 'stale title',
      classified_at: '2026-07-28T11:59:00Z',
      classified_provider: null,
    });

    expect(screen.getByText('call the dentist')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: UNJUDGED_MARK })).toBeInTheDocument();
    expect(rowBody('call the dentist')).not.toHaveClass('ring-muted-foreground/50');
  });

  it('does not ring a row that was already judged when it mounted', () => {
    // A reload seeds every judged row at once. Only an ARRIVAL is news.
    renderTasks([VERDICT], { folders: [FOLDER] });

    expect(screen.getByRole('img', { name: MODEL_MARK })).toBeInTheDocument();
    expect(rowBody('call the dentist')).not.toHaveClass('ring-muted-foreground/50');
  });

  it('updates a select-mode row too, quietly', async () => {
    // Mid-triage the row is one toggle button whose ring already means "selected", so the
    // verdict arrives without one — but arrive it must, since these are the labels you are
    // about to dispatch on.
    const user = userEvent.setup();
    renderSelectableInbox([{ ...CAPTURE, item_type: 'unclassified' }]);
    await user.click(screen.getByRole('button', { name: 'Select' }));

    emitVerdict({ ...VERDICT, item_type: 'unclassified' });

    expect(screen.getByRole('img', { name: MODEL_MARK })).toBeInTheDocument();
  });
});
