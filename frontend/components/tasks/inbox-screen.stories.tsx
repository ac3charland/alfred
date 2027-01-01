import type { Decorator, Meta, StoryObj } from '@storybook/nextjs';
import { expect, userEvent, within } from 'storybook/test';

import { CodeProvider } from '@/lib/stores/code-store';
import type { ItemNode } from '@/lib/tree';
import type { Epic, Project } from '@/lib/types';

import { InboxScreen } from './inbox-screen';

const PROJECTS: Project[] = [
  {
    color: null,
    description: null,
    cloud_environment: null,
    exclude_from_pr_ratio: false,
    id: 'p-alf',
    name: 'Alfred',
    key: 'ALF',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    github_url: null,
    ref_seq: 0,
    created_at: '2025-01-01T00:00:00Z',
  },
];

const EPICS: Epic[] = [
  {
    id: 'e-104',
    project_id: 'p-alf',
    name: 'Inbox triage',
    notes: null,
    ref_number: 104,
    ref: 'ALF-104',
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    created_at: '2025-01-01T00:00:00Z',
  },
];

/**
 * The Inbox capture box parses project prefixes, and the row's project/epic chips read the
 * code store, so it needs the project + epic lists.
 */
const withCodeProvider: Decorator = (Story) => (
  <CodeProvider
    initialProjects={PROJECTS}
    initialEpics={EPICS}
    initialStories={[]}
    initialFinished={['all']}
  >
    <Story />
  </CodeProvider>
);

/**
 * Wrap the screen in a fixed-width, auto-height frame so the visual snapshot is a tight,
 * deterministic crop (the screen's own `flex-1` + growing spacers would otherwise stretch to
 * the viewport height and swamp the content in empty space). One factory per width so the
 * desktop and mobile stories can each request their own.
 */
function withFrame(widthClass: string): Decorator {
  return (Story) => (
    <div data-testid="inbox-frame" className={`${widthClass} bg-background`}>
      <Story />
    </div>
  );
}

const BASE_NODE: ItemNode = {
  id: 'item-1',
  title: 'Draft the launch announcement',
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
  children: [],
};

/**
 * The two provenance columns in the combinations a real row can hold. `BASE_NODE`'s own nulls
 * are the third — nothing has judged the row yet. Spread one over a fixture to say who filled
 * its labels in; the row draws a small grey glyph after its title accordingly.
 */
const CLASSIFIED_BY_MODEL = {
  classified_at: '2025-01-01T10:02:00Z',
  classified_provider: 'anthropic',
  classified_model: 'claude-haiku-4-5',
  classified_prompt_version: 1,
} satisfies Partial<ItemNode>;

/** What the claim trigger writes when a human edits a label first: a stamp, and no provider. */
const CLAIMED_BY_HAND = { classified_at: '2025-01-01T10:02:00Z' } satisfies Partial<ItemNode>;

const NODES: ItemNode[] = [
  { ...BASE_NODE, ...CLASSIFIED_BY_MODEL },
  {
    ...BASE_NODE,
    ...CLAIMED_BY_HAND,
    id: 'item-2',
    title: 'Reply to the recruiter',
    created_at: '2025-01-01T09:00:00Z',
  },
];

/**
 * The Inbox holding the one row that only becomes possible once residency is its own column:
 * an item whose `folder_id` already points at a folder while `dispatched_at` is still null, beside
 * an ordinary capture. Nothing renders either field, so the two rows are indistinguishable — which
 * is the claim: the folder is a guess about where it would land, not a statement that it has left.
 */
const UNDISPATCHED_NODES: ItemNode[] = [
  {
    ...BASE_NODE,
    ...CLASSIFIED_BY_MODEL,
    id: 'item-3',
    title: 'Call the dentist to reschedule the cleaning',
    folder_id: 'f-health',
    dispatched_at: null,
    created_at: '2025-01-01T10:00:00Z',
  },
  {
    ...BASE_NODE,
    id: 'item-4',
    title: 'That thing Mark mentioned about the roof',
    created_at: '2025-01-01T09:00:00Z',
  },
];

const meta = {
  title: 'Tasks/InboxScreen',
  component: InboxScreen,
  tags: ['autodocs'],
  decorators: [withCodeProvider],
  parameters: {
    layout: 'fullscreen',
    // The inbox list is read from the TasksProvider store (seeded by the page);
    // seed it here so the revealed list shows tasks.
    store: { tasks: NODES },
  },
} satisfies Meta<typeof InboxScreen>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The bare landing screen: capture box + a subtle "View inbox" link, no items. */
export const Landing: Story = {
  args: {
    open: false,
  },
};

/** The inbox revealed: the task list fades in below the capture box. */
export const Inbox: Story = {
  args: {
    open: true,
  },
};

/**
 * The revealed inbox at the desktop default viewport — capture box, the Inbox header row, and
 * the seeded task list — captured in a fixed-width frame for a deterministic crop.
 */
export const DesktopInbox: Story = {
  args: { open: true },
  decorators: [withFrame('w-[640px]')],
  parameters: {
    visualTest: { target: '[data-testid="inbox-frame"]' },
  },
};

/**
 * The Inbox with an item that already carries a folder but has never been dispatched, sitting
 * beside a plain capture. Both are in the Inbox, and they look the same — the folder is where the
 * item WOULD land, not where it lives. The folder is seeded into the store (ALF-178) so the row's
 * Folder chip actually renders — without it the first row would be dispatch-ready with no visible
 * reason why, since `FolderChip` draws nothing for a folder id the store can't resolve.
 */
export const UndispatchedFolderedItem: Story = {
  args: { open: true },
  decorators: [withFrame('w-[640px]')],
  parameters: {
    store: {
      folders: [
        { id: 'f-health', name: 'Health', created_at: '2025-01-01T00:00:00Z', sort_order: 1 },
      ],
      tasks: UNDISPATCHED_NODES,
    },
    visualTest: { target: '[data-testid="inbox-frame"]' },
  },
};

/**
 * The same revealed inbox at a phone viewport (390×844): the capture box and task rows take the
 * full width and the rows adopt their `md:`-gated mobile card layout.
 */
export const MobileInbox: Story = {
  args: { open: true },
  decorators: [withFrame('w-[390px]')],
  parameters: {
    visualTest: { target: '[data-testid="inbox-frame"]', viewport: { width: 390, height: 844 } },
  },
};

/**
 * The Inbox mid-triage: four rows side by side — a task labelled with a folder and a due date
 * (folder + due-date chips, no row badge — ALF-224), a code item with the `code` icon in its
 * checkbox slot carrying both pre-factory hints (project + epic chips), a bare task (nothing but
 * the provenance mark), and an unclassified capture (nothing at all). Every label the dispatch
 * decision rests on is on the rows — including who filled it in: the first two came from the
 * classifier, the third was claimed by a human edit, and the last has not been judged.
 */
export const MidTriage: Story = {
  args: { open: true },
  decorators: [withFrame('w-[640px]')],
  parameters: {
    store: {
      folders: [
        { id: 'f-health', name: 'Health', created_at: '2025-01-01T00:00:00Z', sort_order: 1 },
      ],
      tasks: [
        {
          ...BASE_NODE,
          ...CLASSIFIED_BY_MODEL,
          id: 'triage-1',
          title: 'Call the dentist friday to reschedule the cleaning',
          folder_id: 'f-health',
          // Far-future literal (see task-row.stories.tsx / task-detail-panel.stories.tsx) so the
          // due-date badge always renders the absolute "Aug 7" label instead of drifting to a
          // relative "Today"/"Tomorrow"/"Yesterday" label depending on the run date.
          due_date: '2099-08-07',
          created_at: '2025-01-01T10:00:00Z',
        },
        {
          ...BASE_NODE,
          ...CLASSIFIED_BY_MODEL,
          id: 'triage-2',
          title: 'Alfred should let me snooze an item until next week',
          item_type: 'code',
          intended_project_id: 'p-alf',
          intended_epic_id: 'e-104',
          created_at: '2025-01-01T09:00:00Z',
        },
        {
          ...BASE_NODE,
          ...CLAIMED_BY_HAND,
          id: 'triage-3',
          title: 'Book the van for the move',
          created_at: '2025-01-01T08:00:00Z',
        },
        {
          ...BASE_NODE,
          id: 'triage-4',
          title: 'That thing Mark mentioned about the roof',
          item_type: 'unclassified',
          created_at: '2025-01-01T07:00:00Z',
        },
      ],
    },
    visualTest: { target: '[data-testid="inbox-frame"]' },
  },
};

/**
 * Select mode with all three types stacked: a task and a code item each carry their ALF-224 icon
 * beside the selection tick box (`square-check-big` / `code`), while the untriaged capture's tick
 * box carries none — no icon is defined for `unclassified`, so it stays the row whose eligibility
 * for the bulk actions you cannot read from the row alone. No row badges anywhere (ALF-224).
 */
export const SelectMode: Story = {
  args: { open: true },
  decorators: [withFrame('w-[640px]')],
  parameters: {
    store: {
      tasks: [
        {
          ...BASE_NODE,
          ...CLASSIFIED_BY_MODEL,
          id: 'sel-1',
          title: 'Draft the launch announcement',
          created_at: '2025-01-01T10:00:00Z',
        },
        {
          ...BASE_NODE,
          ...CLASSIFIED_BY_MODEL,
          id: 'sel-2',
          title: 'Alfred should let me snooze an item until next week',
          item_type: 'code',
          created_at: '2025-01-01T09:00:00Z',
        },
        {
          ...BASE_NODE,
          id: 'sel-3',
          title: 'That thing Mark mentioned about the roof',
          item_type: 'unclassified',
          created_at: '2025-01-01T08:00:00Z',
        },
      ],
    },
    visualTest: { target: '[data-testid="inbox-frame"]' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Select' }));
    await expect(canvas.getByRole('img', { name: 'Code' })).toBeInTheDocument();
  },
};

/**
 * The provenance mark (ALF-180) with all three states stacked: a row the classifier judged, a
 * row a human edit claimed, a row nothing has judged yet — and a fourth whose title wraps, so
 * the mark can be seen travelling with the last word rather than dropping to a line of its own.
 * The mark is the only difference between these rows; everything else is deliberately bare.
 */
export const Provenance: Story = {
  args: { open: true },
  decorators: [withFrame('w-[640px]')],
  parameters: {
    store: {
      tasks: [
        {
          ...BASE_NODE,
          ...CLASSIFIED_BY_MODEL,
          id: 'prov-1',
          title: 'Ask the landlord about the boiler service',
          created_at: '2025-01-01T10:00:00Z',
        },
        {
          ...BASE_NODE,
          ...CLAIMED_BY_HAND,
          id: 'prov-2',
          title: 'Book the van for the move',
          created_at: '2025-01-01T09:00:00Z',
        },
        {
          ...BASE_NODE,
          id: 'prov-3',
          title: 'That thing Mark mentioned about the roof',
          created_at: '2025-01-01T08:00:00Z',
        },
        {
          ...BASE_NODE,
          ...CLASSIFIED_BY_MODEL,
          id: 'prov-4',
          title:
            'Write up the long overdue retrospective on the kitchen renovation, including the bit about the tiles',
          created_at: '2025-01-01T07:00:00Z',
        },
      ],
    },
    visualTest: { target: '[data-testid="inbox-frame"]' },
  },
};

const FILED_AND_CAPTURED = {
  tasks: [
    {
      ...BASE_NODE,
      id: 'filed-1',
      title: 'Bug: the weekly digest lists a completed task twice',
      item_type: 'code',
      created_by_agent: true,
      source_session_id: 'session_01Filed',
      created_at: '2025-01-01T10:00:00Z',
    },
    {
      ...BASE_NODE,
      id: 'filed-2',
      title: 'Alfred should let me snooze an item until next week',
      item_type: 'code',
      created_at: '2025-01-01T09:00:00Z',
    },
  ],
};

/** A code item a Claude session filed wears the **Claude** badge; the owner's own capture doesn't. */
export const FiledByClaude: Story = {
  args: { open: true },
  decorators: [withFrame('w-[640px]')],
  parameters: {
    store: FILED_AND_CAPTURED,
    visualTest: { target: '[data-testid="inbox-frame"]' },
  },
};

/** The same two rows in select mode, where the badge still says which one to read first. */
export const FiledByClaudeSelectMode: Story = {
  args: { open: true },
  decorators: [withFrame('w-[640px]')],
  parameters: {
    store: FILED_AND_CAPTURED,
    visualTest: { target: '[data-testid="inbox-frame"]' },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Select' }));
    await expect(canvas.getByRole('img', { name: 'Filed by a Claude session' })).toBeVisible();
  },
};
