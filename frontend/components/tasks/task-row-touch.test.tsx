/**
 * On a touch device every secondary list on a task row — from the ⋯ menu or from a chip — opens
 * in a bottom sheet. Geometry, the menu-to-sheet focus hand-off and dragging need a layout
 * engine, so those live in e2e/mobile-pickers.spec.ts.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as apiClient from '@/lib/api-client';
import { pinClock } from '@/lib/pin-clock';
import type { TaskScope } from '@/lib/stores/tasks-store';
import { useTaskActions } from '@/lib/stores/tasks-store';
import { renderWithProviders } from '@/lib/test-utils';
import type { Epic, Folder, Item, Project } from '@/lib/types';

import { TaskList } from './task-list';
import { installTouch } from './touch-test-utils';

pinClock('2026-07-28T12:00:00.000Z');

jest.mock('@/lib/api-client');
const mockUpdateItem = jest.mocked(apiClient.updateItem);

let restoreMatchMedia: () => void;
beforeEach(() => {
  restoreMatchMedia = installTouch();
  // Never settles: these tests read the optimistic write, not the server's answer.
  mockUpdateItem.mockReturnValue(new Promise<Item>(() => {}));
});
afterEach(() => {
  restoreMatchMedia();
});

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

const FOLDER: Folder = {
  description: null,
  id: 'folder-1',
  name: 'Work',
  created_at: '2025-01-01T09:00:00Z',
  sort_order: 1,
};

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

const CODE_ITEM: Item = {
  ...BASE_ITEM,
  item_type: 'code',
  intended_project_id: PROJECT.id,
  intended_epic_id: EPIC.id,
};

function renderRows(items: Item[]) {
  // A filed (dispatched) row lives in its folder's view; everything else is in the Inbox.
  const filed = items.find((item) => item.dispatched_at !== null)?.folder_id;
  const scope: TaskScope =
    typeof filed === 'string' ? { type: 'folder', folderId: filed } : { type: 'inbox' };
  return renderWithProviders(<TaskList scope={scope} />, {
    folders: [FOLDER],
    tasks: items,
    projects: [PROJECT],
    epics: [EPIC],
  });
}

type User = ReturnType<typeof userEvent.setup>;

/** ⋯ → the named entry, which closes the menu and raises the sheet. */
async function openFromMenu(user: User, entry: string, sheetTitle: string): Promise<HTMLElement> {
  await user.click(screen.getByRole('button', { name: 'More actions' }));
  await user.click(await screen.findByRole('menuitem', { name: entry }));
  const sheet = await screen.findByRole('dialog', { name: sheetTitle });
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  return sheet;
}

/** The sheet's option rows as text, without the header's close button. */
function rowsOf(sheet: HTMLElement): string[] {
  return within(sheet)
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-label') !== 'Close')
    .map((button) => button.textContent);
}

function tickedIn(sheet: HTMLElement): string[] {
  return within(sheet)
    .queryAllByRole('button', { current: true })
    .map((button) => button.textContent);
}

async function expectSheetGone() {
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
}

describe('the ⋯ menu on touch', () => {
  it.each([
    {
      entry: 'Due date…',
      title: 'Due date',
      item: BASE_ITEM,
      rows: ['Today', 'Tomorrow', 'Next week', 'Custom…'],
      ticked: [],
    },
    {
      entry: 'Priority…',
      title: 'Priority',
      item: BASE_ITEM,
      rows: ['No priority', 'High', 'Medium', 'Low'],
      ticked: ['No priority'],
    },
    {
      entry: 'Folder…',
      title: 'Folder',
      item: BASE_ITEM,
      rows: ['No folder', 'Work'],
      ticked: ['No folder'],
    },
    {
      entry: 'Project…',
      title: 'Project',
      item: CODE_ITEM,
      rows: ['No project', 'AlfredALF'],
      ticked: ['AlfredALF'],
    },
    {
      entry: 'Epic…',
      title: 'Epic',
      item: CODE_ITEM,
      // The current epic is hoisted above the clear entry.
      rows: ['Inbox triageALF-140', 'No epic'],
      ticked: ['Inbox triageALF-140'],
    },
    {
      entry: 'Classify as…',
      title: 'Classify as',
      item: BASE_ITEM,
      rows: ['Task', 'Code'],
      ticked: [],
    },
    {
      entry: 'Move to…',
      title: 'Move to',
      item: { ...BASE_ITEM, folder_id: FOLDER.id, dispatched_at: '2025-01-01T11:00:00Z' },
      rows: ['Inbox', 'Work'],
      ticked: [],
    },
  ])('opens $title as a sheet', async ({ entry, title, item, rows, ticked }) => {
    const user = userEvent.setup();
    renderRows([item]);

    const sheet = await openFromMenu(user, entry, title);

    expect(rowsOf(sheet)).toEqual(rows);
    expect(tickedIn(sheet)).toEqual(ticked);
  });

  it('draws the dividers under No priority and Next week', async () => {
    const user = userEvent.setup();
    renderRows([BASE_ITEM]);

    const priority = await openFromMenu(user, 'Priority…', 'Priority');
    expect(within(priority).getByRole('separator').previousElementSibling).toHaveTextContent(
      'No priority',
    );
    await user.keyboard('[Escape]');
    await expectSheetGone();

    const due = await openFromMenu(user, 'Due date…', 'Due date');
    expect(within(due).getByRole('separator').previousElementSibling).toHaveTextContent(
      'Next week',
    );
  });

  it('saves the pick, closes, and returns focus to the ⋯ button', async () => {
    const user = userEvent.setup();
    renderRows([BASE_ITEM]);

    const sheet = await openFromMenu(user, 'Priority…', 'Priority');
    await user.click(within(sheet).getByRole('button', { name: 'High' }));

    await expectSheetGone();
    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { priority: 'high' });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'More actions' })).toHaveFocus();
    });
  });

  it('closes on × and writes nothing', async () => {
    const user = userEvent.setup();
    renderRows([BASE_ITEM]);

    const sheet = await openFromMenu(user, 'Priority…', 'Priority');
    await user.click(within(sheet).getByRole('button', { name: 'Close' }));

    await expectSheetGone();
    expect(mockUpdateItem).not.toHaveBeenCalled();
  });

  it('swaps to the calendar in the same sheet for Custom…, and a day saves and closes', async () => {
    const user = userEvent.setup();
    renderRows([BASE_ITEM]);

    const sheet = await openFromMenu(user, 'Due date…', 'Due date');
    await user.click(within(sheet).getByRole('button', { name: 'Custom…' }));

    expect(screen.getByRole('dialog', { name: 'Due date' })).toBe(sheet);
    await user.click(within(sheet).getByRole('button', { name: 'July 30, 2026' }));

    await expectSheetGone();
    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: '2026-07-30' });
  });

  it('keeps the calendar open when a time is committed', async () => {
    const user = userEvent.setup();
    renderRows([{ ...BASE_ITEM, due_date: '2026-07-30' }]);

    const sheet = await openFromMenu(user, 'Due date…', 'Due date');
    await user.click(within(sheet).getByRole('button', { name: 'Custom…' }));
    await user.click(within(sheet).getByRole('button', { name: 'Add time' }));
    fireEvent.change(within(sheet).getByLabelText('Due time'), { target: { value: '15:30' } });
    fireEvent.blur(within(sheet).getByLabelText('Due time'));

    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_time: '15:30' });
    expect(screen.getByRole('dialog', { name: 'Due date' })).toBeInTheDocument();
  });

  it('keeps Epic… disabled with its hint while no project is set', async () => {
    const user = userEvent.setup();
    renderRows([{ ...CODE_ITEM, intended_project_id: null, intended_epic_id: null }]);

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    const entry = await screen.findByRole('menuitem', { name: /Epic…/ });

    expect(entry).toHaveAttribute('data-disabled');
    expect(entry).toHaveTextContent('Pick a project first');
  });
});

async function openDetails(user: User) {
  await user.click(screen.getByRole('button', { name: 'More actions' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Open details' }));
  return screen.findByTestId('task-detail-panel');
}

describe('a sheet whose field goes away', () => {
  it('closes, rather than offering values the row can no longer take', async () => {
    const user = userEvent.setup();
    const takeActions = jest.fn<undefined, [ReturnType<typeof useTaskActions>]>();
    function Actions() {
      takeActions(useTaskActions());
      return null;
    }
    renderWithProviders(
      <>
        <TaskList scope={{ type: 'inbox' }} />
        <Actions />
      </>,
      { folders: [FOLDER], tasks: [BASE_ITEM], projects: [PROJECT], epics: [EPIC] },
    );
    await openFromMenu(user, 'Priority…', 'Priority');

    // Reclassified from under the open sheet: a knowledge row has no priority.
    act(() => {
      void takeActions.mock.lastCall?.[0].classifyItem(BASE_ITEM.id, 'knowledge');
    });

    await expectSheetGone();
  });
});

describe('row and detail chips on touch', () => {
  it.each([
    {
      chip: 'Priority: High',
      title: 'Priority',
      item: { ...BASE_ITEM, priority: 'high' as const },
    },
    {
      chip: 'Folder: Work',
      title: 'Folder',
      item: { ...BASE_ITEM, folder_id: FOLDER.id },
    },
    { chip: 'Project: ALF', title: 'Project', item: CODE_ITEM },
    { chip: 'Epic: ALF-140', title: 'Epic', item: CODE_ITEM },
    {
      chip: 'Due date: 2026-07-30',
      title: 'Due date',
      item: { ...BASE_ITEM, due_date: '2026-07-30' },
    },
  ])('opens the $title sheet from the row chip', async ({ chip, title, item }) => {
    const user = userEvent.setup();
    renderRows([item]);

    await user.click(screen.getByRole('button', { name: chip }));

    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
  });

  it('offers No epic from the row chip too, so it lists what Open details lists', async () => {
    const user = userEvent.setup();
    renderRows([CODE_ITEM]);

    await user.click(screen.getByRole('button', { name: 'Epic: ALF-140' }));
    const sheet = await screen.findByRole('dialog', { name: 'Epic' });

    expect(rowsOf(sheet)).toEqual(['Inbox triageALF-140', 'No epic']);
  });

  it('opens the due chip straight on the calendar, with the day selected', async () => {
    const user = userEvent.setup();
    renderRows([{ ...BASE_ITEM, due_date: '2026-07-30' }]);

    await user.click(screen.getByRole('button', { name: 'Due date: 2026-07-30' }));
    const sheet = await screen.findByRole('dialog', { name: 'Due date' });

    expect(within(sheet).getByRole('button', { name: 'July 30, 2026' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it.each([
    { chip: 'Due date', title: 'Due date', item: BASE_ITEM },
    { chip: 'Repeat', title: 'Repeat', item: BASE_ITEM },
    { chip: 'Priority', title: 'Priority', item: BASE_ITEM },
    { chip: 'Folder', title: 'Folder', item: BASE_ITEM },
    { chip: 'Project', title: 'Project', item: { ...CODE_ITEM, intended_epic_id: null } },
    { chip: 'Epic', title: 'Epic', item: { ...CODE_ITEM, intended_epic_id: null } },
  ])('opens the $title sheet from Open details', async ({ chip, title, item }) => {
    const user = userEvent.setup();
    renderRows([item]);
    const panel = await openDetails(user);

    await user.click(within(panel).getByRole('button', { name: chip }));

    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
  });

  it('closes only the sheet on a press on the dimmed area, keeping the panel and its draft', async () => {
    const user = userEvent.setup();
    renderRows([BASE_ITEM]);
    const panel = await openDetails(user);
    await user.type(within(panel).getByRole('textbox', { name: 'Notes' }), 'half a thought');
    await user.click(within(panel).getByRole('button', { name: 'Priority' }));
    await screen.findByRole('dialog', { name: 'Priority' });

    const dimmed = document.querySelector('[data-floating-layer]');
    if (!(dimmed instanceof HTMLElement)) throw new Error('no dimmed area');
    await user.click(dimmed);

    await expectSheetGone();
    expect(screen.getByTestId('task-detail-panel')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveValue('half a thought');
  });

  it('hands Repeat → Custom… to the recurrence editor', async () => {
    const user = userEvent.setup();
    renderRows([BASE_ITEM]);
    const panel = await openDetails(user);

    await user.click(within(panel).getByRole('button', { name: 'Repeat' }));
    const sheet = await screen.findByRole('dialog', { name: 'Repeat' });
    await user.click(within(sheet).getByRole('button', { name: 'Custom…' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Repeat' })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
