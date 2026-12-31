import type { Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';

import { PickerSheet, SheetOptionList } from '@/components/atoms/picker-sheet';
import { DueDatePicker } from '@/components/tasks/due-date-picker';
import { epicOptions, priorityOptions } from '@/lib/tasks/label-options';
import type { Epic } from '@/lib/types';

/**
 * The touch picker sheet as a phone draws it: a long epic list with names that wrap, the short
 * priority list with its divider and glyphs, and the calendar filling the sheet's width.
 */

const EPIC_NAMES = [
  'Inbox triage and dispatch',
  'Agent orchestration: refinement through merge, and everything that happens in between',
  'supercalifragilisticexpialidocious_configuration_override_flag_v2',
  'Comms triage',
  'Habit tracking',
  'Reader',
  'Mobile polish pass',
  'Wiki',
  'Weekly planning',
  'Code dashboard',
  'Search',
  'Notifications',
  'Cost ledger',
  'Design system',
];

const EPICS: Epic[] = EPIC_NAMES.map((name, index) => ({
  id: `epic-${String(index)}`,
  project_id: 'p1',
  name,
  notes: null,
  ref_number: 120 + index * 9,
  ref: `ALF-${String(120 + index * 9)}`,
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  created_at: '2025-01-01T00:00:00Z',
}));

const nothing = () => {};

const meta = {
  title: 'Atoms/PickerSheet',
  component: PickerSheet,
  // Portalled, so the capture has to take the whole page.
  parameters: { visualTest: { target: 'body', viewport: { width: 390, height: 844 } } },
  args: { open: true, onOpenChange: nothing },
} satisfies Meta<typeof PickerSheet>;

export default meta;

type Story = StoryObj<typeof meta>;

export const LongEpicList: Story = {
  args: {
    title: 'Epic',
    children: (
      <SheetOptionList
        options={epicOptions(EPICS, 'No epic', 'epic-1')}
        value="epic-1"
        onSelect={nothing}
      />
    ),
  },
};

export const Priority: Story = {
  args: {
    title: 'Priority',
    children: (
      <SheetOptionList
        options={priorityOptions()}
        value="medium"
        separatorAfter={0}
        onSelect={nothing}
      />
    ),
  },
};

export const Calendar: Story = {
  args: {
    title: 'Due date',
    // A long-past month, so no cell is ever "today" and the capture doesn't move with the clock.
    children: (
      <DueDatePicker
        fill
        dueDate="2025-07-15"
        dueTime={null}
        onSelect={nothing}
        onClear={nothing}
        onSetTime={nothing}
      />
    ),
  },
};
