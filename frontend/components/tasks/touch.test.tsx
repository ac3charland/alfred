import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as apiClient from '@/lib/api-client';
import { pinClock } from '@/lib/pin-clock';
import { renderWithProviders } from '@/lib/test-utils';
import type { Item } from '@/lib/types';

import { CaptureBox } from './capture-box';
import { InboxBulkBar, InboxSelectToggle } from './inbox-bulk-bar';
import { TaskList } from './task-list';
import { TodayView } from './today-view';
import { installTouch } from './touch-test-utils';

jest.mock('@/lib/api-client');
const mockUpdateItem = jest.mocked(apiClient.updateItem);

pinClock('2026-09-06T09:00:00');

const ITEM: Item = {
  id: 'item-1',
  title: 'Water the plants',
  notes: null,
  source_url: null,
  item_type: 'task',
  created_at: '2026-01-01T00:00:00Z',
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

const FILED = { folder_id: 'f1', dispatched_at: '2026-01-01T00:00:00Z' };

function renderInbox(items: Item[] = [ITEM]) {
  return renderWithProviders(
    <>
      <InboxSelectToggle />
      <TaskList scope={{ type: 'inbox' }} emptyMessage="Empty" selectable />
      <InboxBulkBar />
    </>,
    { tasks: items },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('task row title editor', () => {
  it('opens from the menu "Rename" item, shown on touch only', async () => {
    const user = userEvent.setup();
    renderInbox();

    await user.click(screen.getByRole('button', { name: /more actions/i }));
    const rename = await screen.findByRole('menuitem', { name: 'Rename' });
    expect(rename).toHaveClass('hidden', 'touch:flex');
    await user.click(rename);

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Edit title' })).toHaveFocus();
    });
    expect(screen.getByRole('textbox', { name: 'Edit title' })).toHaveValue('Water the plants');
  });

  it('keeps the confirm check beside the input below md, dissolving only at md+', () => {
    renderInbox();
    fireEvent.doubleClick(screen.getByText('Water the plants'));

    const form = screen.getByRole('textbox', { name: 'Edit title' }).closest('form');
    expect(form).toHaveClass('flex', 'md:contents');
    expect(form).not.toHaveClass('contents');
  });
});

describe('select mode row', () => {
  it('stacks a two-line title over its badges on touch', async () => {
    const user = userEvent.setup();
    renderInbox();
    await user.click(screen.getByRole('button', { name: 'Select' }));

    const title = screen.getByText('Water the plants');
    expect(title).toHaveClass('truncate', 'touch:line-clamp-2', 'touch:whitespace-normal');
    expect(title.parentElement?.parentElement).toHaveClass('flex-col', 'md:contents');
  });
});

async function select(items: Item[]) {
  const user = userEvent.setup();
  renderInbox(items);
  await user.click(screen.getByRole('button', { name: 'Select' }));
  await user.click(screen.getByRole('button', { name: 'Select "Water the plants"' }));
  return screen.getByRole('region', { name: 'Bulk actions' });
}

describe('bulk action bar', () => {
  let rect: jest.SpyInstance;
  beforeEach(() => {
    rect = jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 358, height: 150 } as DOMRect);
  });
  afterEach(() => {
    rect.mockRestore();
  });

  it('reserves the measured height of the bar on touch, keeping h-20 otherwise', async () => {
    await select([ITEM]);

    const spacer = screen.getByTestId('bulk-bar-spacer');
    expect(spacer.className).toContain('h-20');
    expect(spacer.className).toContain('touch:h-');
    await waitFor(() => {
      expect(spacer.style.getPropertyValue('--bulk-bar-height')).toBe('166px');
    });
  });

  it('says why an action is disabled in visible text on touch', async () => {
    await select([{ ...ITEM, item_type: 'code' }]);

    const reasons = screen.getByTestId('bulk-bar-reasons');
    expect(reasons).toHaveClass('hidden', 'touch:block');
    expect(reasons).toHaveTextContent('Only tasks and unclassified items can be filed');
  });
});

describe('triage row', () => {
  const overdue = { ...ITEM, ...FILED, due_date: '2026-09-05', priority: 'high' as const };
  const folders = [
    {
      id: 'f1',
      name: 'Home',
      created_at: '2026-01-01T00:00:00Z',
      sort_order: 1,
      description: null,
    },
  ];

  it('reschedules from the due chip', async () => {
    mockUpdateItem.mockResolvedValue({ ...overdue, due_date: null });
    const user = userEvent.setup();
    renderWithProviders(<TodayView />, { tasks: [overdue], folders });

    await user.click(screen.getByRole('button', { name: /due date/i }));
    await user.click(await screen.findByRole('button', { name: 'Clear' }));

    expect(mockUpdateItem).toHaveBeenCalledWith('item-1', { due_date: null });
  });

  it('gives the title two lines and the whole content column as its link on touch', () => {
    renderWithProviders(<TodayView />, { tasks: [overdue], folders });

    const link = screen.getByRole('link', { name: 'Water the plants' });
    expect(link).toHaveClass('truncate', 'touch:line-clamp-2', 'touch:after:inset-0');
    // The gap keeps the chips' 44px hit areas off the title's last line.
    expect(link.parentElement).toHaveClass('relative', 'touch:gap-3');
    // The chips stay above the stretched link.
    expect(screen.getByRole('button', { name: /due date/i }).parentElement).toHaveClass(
      'touch:[&_button]:relative',
    );
  });

  it('keeps the chevron spacer out of the phone layout and the checkbox area clear of it', () => {
    renderWithProviders(<TodayView />, { tasks: [overdue], folders });

    const row = within(screen.getByRole('list', { name: 'Tasks due today' }));
    const checkbox = row.getByRole('button', { name: /mark .* complete/i });
    expect(checkbox).toHaveClass('touch:mr-0.5');
    expect(checkbox.previousElementSibling).toHaveClass('max-md:hidden', 'touch:mr-3.5');
  });
});

describe('compact capture on touch', () => {
  let restore: () => void;
  beforeEach(() => {
    restore = installTouch();
  });
  afterEach(() => {
    restore();
  });

  it('keeps typed text when the field blurs', async () => {
    const onDismiss = jest.fn();
    const user = userEvent.setup();
    renderWithProviders(<CaptureBox compact onDismiss={onDismiss} />);
    const input = screen.getByRole('textbox');

    await user.type(input, 'Draft');
    act(() => {
      input.blur();
    });

    expect(onDismiss).not.toHaveBeenCalled();
    expect(input).toHaveValue('Draft');
    expect(input).toHaveAttribute('enterkeyhint', 'send');
  });

  it('still dismisses an empty box on blur', () => {
    const onDismiss = jest.fn();
    renderWithProviders(<CaptureBox compact onDismiss={onDismiss} />);

    act(() => {
      screen.getByRole('textbox').blur();
    });

    expect(onDismiss).toHaveBeenCalled();
  });

  it("keeps a row's non-empty add-subtask box open through a tap outside it", async () => {
    const user = userEvent.setup();
    renderInbox();
    await user.click(screen.getByRole('button', { name: /^add subtask$/i }));
    await user.type(screen.getByPlaceholderText(/add subtask/i), 'Draft');

    fireEvent.pointerDown(document.body);

    expect(screen.getByPlaceholderText(/add subtask/i)).toHaveValue('Draft');
  });
});

describe('notes and capture textareas', () => {
  it('drops the keyboard-only hint on touch and labels Return as send', () => {
    renderWithProviders(<CaptureBox />);

    expect(screen.getByText(/shift\+enter for newline/i)).toHaveClass('touch:hidden');
    expect(screen.getByRole('textbox', { name: /capture box/i })).toHaveAttribute(
      'enterkeyhint',
      'send',
    );
  });

  it('sizes the detail panel to the phone and autosizes its notes there', async () => {
    const restore = installTouch();
    const height = jest
      .spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(150);
    const user = userEvent.setup();
    renderInbox([{ ...ITEM, notes: 'A long note' }]);

    await user.click(screen.getByRole('button', { name: /more actions/i }));
    await user.click(await screen.findByRole('menuitem', { name: 'Open details' }));

    expect(screen.getByTestId('task-detail-panel')).toHaveClass('touch:ml-2', 'touch:px-3');
    expect(screen.getByText('Notes')).toHaveClass('touch:text-xs');
    expect(screen.getByRole('textbox', { name: 'Notes' }).style.height).toBe('150px');
    height.mockRestore();
    restore();
  });
});
