import type { Meta, StoryObj } from '@storybook/nextjs';
import { userEvent, within } from 'storybook/test';

import { todayISODate } from '@/lib/date-utils';
import { CodeProvider } from '@/lib/stores/code-store';
import type { ItemNode } from '@/lib/tree';
import type { Epic, Project } from '@/lib/types';

import { TaskRow } from './task-row';
import { taskListContainerClass } from './task-row.styles';

const STORY_PROJECT: Project = {
  color: null,
  description: null,
  cloud_environment: null,
  exclude_from_pr_ratio: false,
  id: 'project-alf',
  name: 'Alfred',
  key: 'ALF',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  github_url: null,
  ref_seq: 0,
  created_at: '2025-01-01T00:00:00Z',
};

const BASE_NODE: ItemNode = {
  id: 'item-1',
  title: 'Write the first draft',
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

const CHILD_NODE: ItemNode = {
  ...BASE_NODE,
  id: 'item-2',
  title: 'Outline key sections',
  parent_id: 'item-1',
  created_at: '2025-01-01T11:00:00Z',
  children: [],
};

const GRANDCHILD_NODE: ItemNode = {
  ...BASE_NODE,
  id: 'item-3',
  title: 'List references',
  parent_id: 'item-2',
  created_at: '2025-01-01T12:00:00Z',
  children: [],
};

const meta = {
  title: 'Tasks/TaskRow',
  component: TaskRow,
  tags: ['autodocs'],
  parameters: {
    layout: 'padded',
  },
  args: {
    depth: 0,
  },
  // The row reads the code store (the epic conversion + the assigned-project chip); wrap in a
  // seeded CodeProvider, mirroring the shell layout that hosts the Tasks view.
  decorators: [
    (Story) => (
      <CodeProvider
        initialProjects={[STORY_PROJECT]}
        initialEpics={[]}
        initialStories={[]}
        initialFinished={['all']}
      >
        <Story />
      </CodeProvider>
    ),
  ],
} satisfies Meta<typeof TaskRow>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Simple: Story = {
  args: {
    node: BASE_NODE,
  },
};

// ── Classification variants — the type-gating matrix made visible. ──

// An unclassified row (what capture creates): no badge, no icon, no completion checkbox, no
// add-subtask affordance — just the title. Classifying it unlocks those (see below).
export const Unclassified: Story = {
  args: {
    node: { ...BASE_NODE, item_type: 'unclassified', title: 'Triage this thought' },
  },
};

// A task row: the full task affordances (checkbox + add-subtask) and no row badge — row badges
// are gone entirely (ALF-224). This is BASE_NODE's type; spelled out for contrast.
export const TaskClassified: Story = {
  args: {
    node: { ...BASE_NODE, item_type: 'task', title: 'Write the first draft' },
  },
};

// A code-classified row: the ALF-224 `code` icon fills the checkbox slot it has none of (no
// row badge), but still NO task affordances. (Notes stay generic — available via "Open
// details" on every type.)
export const CodeClassified: Story = {
  args: {
    node: { ...BASE_NODE, item_type: 'code', title: 'Build the webhook worker' },
  },
};

// A knowledge row — an idea bound for the wiki: the lightbulb fills the checkbox slot (it can't
// be completed), it carries no label chips, and — with the wiki connected — the green pip says
// Dispatch will send it.
export const KnowledgeClassified: Story = {
  args: {
    node: {
      ...BASE_NODE,
      item_type: 'knowledge',
      title: 'Spaced repetition works because forgetting is the signal, not the failure',
    },
  },
  parameters: { store: { wiki: { writable: true } } },
};

// An article row — a captured link bound for the Reader: the open book fills the checkbox slot, and
// with Instapaper connected the green pip says Dispatch will send it. It wears no provenance mark,
// because the classifier never judges one.
export const ArticleClassified: Story = {
  args: {
    node: {
      ...BASE_NODE,
      item_type: 'article',
      title: 'https://worksinprogress.example/issue/why-ferries-are-late',
    },
  },
  parameters: { store: { instapaperConfigured: true } },
};

// A subtask row: title + affordances and no row badge (ALF-67/ALF-224 removed it everywhere).
// ── ALF-129 — an epic under construction: a code parent with ordered code children. ──

const CODE_CHILDREN: ItemNode[] = [
  {
    ...BASE_NODE,
    id: 'story-1',
    title: 'Add plus button',
    item_type: 'code',
    parent_id: 'epic-1',
    sort_order: 1,
    children: [],
  },
  {
    ...BASE_NODE,
    id: 'story-2',
    title: 'Only allow 1-deep',
    item_type: 'code',
    parent_id: 'epic-1',
    sort_order: 2,
    children: [],
  },
  {
    ...BASE_NODE,
    id: 'story-3',
    title: 'Convert on send',
    item_type: 'code',
    parent_id: 'epic-1',
    sort_order: 3,
    children: [],
  },
];

const CODE_PARENT: ItemNode = {
  ...BASE_NODE,
  id: 'epic-1',
  title: 'Construction inbox',
  item_type: 'code',
  intended_project_id: 'project-alf',
  children: CODE_CHILDREN,
};

/**
 * A code parent (an epic under construction) collapsed: the ALF-224 `code` icon in the checkbox
 * slot, the assigned-project chip, the subtask count, and — code root only — the "Add story"
 * affordance.
 */
export const CodeParentWithChildren: Story = {
  args: {
    node: CODE_PARENT,
  },
};

/**
 * The same epic under construction expanded: three code children in their manual order, each
 * with the `code` icon, no checkbox, and no add affordance of their own (stories are 1-deep).
 */
export const CodeParentExpanded: Story = {
  args: {
    node: CODE_PARENT,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Expand subtasks' }));
  },
};

export const Subtask: Story = {
  args: {
    node: { ...CHILD_NODE, title: 'Outline key sections' },
    depth: 1,
  },
};

// A subtask carrying its own priority: the level chip shows on the subtask row just like a
// top-level task's (ALF-63) — subtask priority is set on the detail panel and ranked in the
// Folder view, so it must be visible on the row too.
export const SubtaskWithPriority: Story = {
  args: {
    node: { ...CHILD_NODE, title: 'Outline key sections', priority: 'high' },
    depth: 1,
  },
};

// A task filed in a folder: no row badge (ALF-224 removed it everywhere) and no folder chip
// (the folder view would restate itself). Filed means dispatched, so the fixture carries the
// residency stamp; contrast with TaskClassified (Inbox).
export const TaskInFolder: Story = {
  args: {
    node: {
      ...BASE_NODE,
      title: 'Draft the project brief',
      folder_id: 'f1',
      dispatched_at: '2025-01-02T00:00:00Z',
    },
  },
  parameters: {
    store: {
      folders: [{ id: 'f1', name: 'Work', created_at: '2025-01-01T00:00:00Z' }],
    },
  },
};

export const WithDueDate: Story = {
  args: {
    node: { ...BASE_NODE, due_date: '2099-06-30' },
  },
};

// Story used by the timezone-fix demo: a task due exactly today, which was displayed
// one day early in negative-UTC timezones (CDT) before parseDueDate() was added.
//
// Reads the live clock deliberately, unlike the tests on this branch, which pin it. A test
// asserts a fixed outcome, so a moving "now" makes it flaky; this story's whole subject IS
// "due today", so a literal stops depicting that the day after it is written — as
// '2026-06-16' had, rendering an overdue task under a name promising the opposite.
export const DueDateToday: Story = {
  args: {
    node: { ...BASE_NODE, due_date: todayISODate() },
  },
};

export const WithNotes: Story = {
  args: {
    node: { ...BASE_NODE, notes: 'Check the style guide before starting.' },
  },
};

export const WithChildren: Story = {
  args: {
    node: { ...BASE_NODE, children: [CHILD_NODE] },
  },
};

/**
 * A parent hiding late work (ALF-59). Its four subtasks cover every rule the red tally follows:
 * an overdue direct child and an overdue GRANDCHILD both count (the tally spans the whole
 * subtree, unlike the `completed/total` count beside it); a completed subtask's past-due date
 * doesn't (a finished subtask can't be late); and one due today doesn't either (today isn't yet
 * late). So the row reads `1/4` with a red `2`.
 */
const OVERDUE_SUBTASK_PARENT: ItemNode = {
  ...BASE_NODE,
  children: [
    { ...CHILD_NODE, due_date: '2020-03-04' },
    {
      ...CHILD_NODE,
      id: 'item-2b',
      title: 'Collect the source links',
      sort_order: 1,
      children: [{ ...GRANDCHILD_NODE, parent_id: 'item-2b', due_date: '2020-01-09' }],
    },
    {
      ...CHILD_NODE,
      id: 'item-2c',
      title: 'Pick a working title',
      sort_order: 2,
      due_date: '2020-02-20',
      status: 'completed',
      completed_at: '2020-02-21T09:00:00Z',
    },
    {
      ...CHILD_NODE,
      id: 'item-2d',
      title: 'Book the review slot',
      sort_order: 3,
      due_date: todayISODate(),
    },
  ],
};

/** Collapsed — the whole point of the tally: late work you cannot see is still announced. */
export const WithOverdueSubtasks: Story = {
  args: {
    node: OVERDUE_SUBTASK_PARENT,
  },
};

/**
 * The same parent expanded two levels. The tally stays put on every ancestor while the subtask
 * rows show their own red "Yesterday"/`Mon D` due chips — the parent keeps the running total, and
 * the middle row reports the one overdue grandchild beneath it.
 */
export const OverdueSubtasksExpanded: Story = {
  args: {
    node: OVERDUE_SUBTASK_PARENT,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The root's toggle flips to "Collapse subtasks", so the only "Expand subtasks" left is the
    // one subtask that has children of its own — click it to reveal the overdue grandchild.
    await userEvent.click(canvas.getByRole('button', { name: 'Expand subtasks' }));
    await userEvent.click(await canvas.findByRole('button', { name: 'Expand subtasks' }));
  },
};

export const DeepNesting: Story = {
  args: {
    node: {
      ...BASE_NODE,
      children: [{ ...CHILD_NODE, children: [GRANDCHILD_NODE] }],
    },
    depth: 1,
  },
};

export const WithFolders: Story = {
  args: {
    node: BASE_NODE,
  },
  parameters: {
    store: {
      folders: [
        { id: 'f1', name: 'Work', created_at: '2025-01-01T00:00:00Z' },
        { id: 'f2', name: 'Personal', created_at: '2025-01-02T00:00:00Z' },
      ],
    },
  },
};

export const WithAllMetadata: Story = {
  args: {
    node: {
      ...BASE_NODE,
      due_date: '2099-07-15',
      notes: 'Coordinate with design team on visuals.',
      children: [CHILD_NODE],
    },
  },
};

// An ACTIVE parent with both an active and a completed child. The subtask-count badge
// (top-right) reads completed/total of the direct subtasks; expanding reveals the active child
// plus a "Show completed (N)" toggle that unhides the completed ones.
export const WithCompletedChildren: Story = {
  args: {
    node: {
      ...BASE_NODE,
      children: [
        CHILD_NODE,
        {
          ...CHILD_NODE,
          id: 'item-2b',
          title: 'Lock the date',
          status: 'completed',
          completed_at: '2025-01-02T09:00:00Z',
          created_at: '2025-01-01T09:00:00Z',
        },
      ],
    },
  },
};

export const Completed: Story = {
  args: {
    node: {
      ...BASE_NODE,
      status: 'completed',
      completed_at: '2025-01-02T09:00:00Z',
    },
    isCompletedView: true,
  },
};

export const CompletedWithChildren: Story = {
  args: {
    node: {
      ...BASE_NODE,
      status: 'completed',
      completed_at: '2025-01-02T09:00:00Z',
      children: [{ ...CHILD_NODE, status: 'completed', completed_at: '2025-01-02T09:00:00Z' }],
    },
    isCompletedView: true,
  },
};

// A completed root item shows its parent folder (or "Inbox") in low-contrast text
// beneath the title, prefixed with the list-check icon — the Completed-screen context label.
export const CompletedInFolder: Story = {
  args: {
    node: {
      ...BASE_NODE,
      title: 'Ship the onboarding email',
      status: 'completed',
      completed_at: '2025-01-02T09:00:00Z',
      folder_id: 'f1',
    },
    isCompletedView: true,
  },
  parameters: {
    store: {
      folders: [{ id: 'f1', name: 'Work', created_at: '2025-01-01T00:00:00Z' }],
    },
  },
};

// A long title that wraps to multiple lines, proving the controls remain visible.
// This story also serves as the primary visual-snapshot evidence for ALF-31.
export const LongTitle: Story = {
  args: {
    node: {
      ...BASE_NODE,
      item_type: 'task',
      due_date: '2099-12-31',
      title:
        'Coordinate the cross-functional review of the Q3 product roadmap and make sure all stakeholders have signed off on the final deliverable list before the all-hands',
    },
  },
  parameters: {
    visualTest: { target: '#storybook-root' },
  },
};

// A long unbroken string (no spaces) — exercises the break-words rule so the column
// wraps even when there are no natural word-break points.
export const LongTitleUnbroken: Story = {
  args: {
    node: {
      ...BASE_NODE,
      item_type: 'task',
      title:
        'https://www.example.com/really-long-path/to/some/deeply/nested/resource?query=value&other=value2&more=value3',
    },
  },
  parameters: {
    visualTest: { target: '#storybook-root' },
  },
};

// A → B → C → D → E → F: the active ancestor chain (filtered out of the completed view),
// seeded into the store so the completed leaf "G" can render its full breadcrumb.
const ANCESTOR_CHAIN: ItemNode[] = ['A', 'B', 'C', 'D', 'E', 'F'].map((title, index) => ({
  ...BASE_NODE,
  id: `chain-${String(index)}`,
  title,
  parent_id: index === 0 ? null : `chain-${String(index - 1)}`,
  children: [],
}));

// ── Mobile card layout (ALF-86) ──

// A mobile grandchild, so the expanded card shows two levels of nesting inside one card.
const REUNION_GRANDCHILD: ItemNode = {
  ...BASE_NODE,
  id: 'm-gc1',
  title: 'Compare rental agencies',
  parent_id: 'm-sc1',
};

// An expanded top-level card ("Go to Charland reunion") whose subtasks — one carrying its own
// due / priority / count footer — sit INSIDE the card, a collapsed card with a count, and a
// long-title leaf whose badges drop to a footer so the title gets the card's full width.
const REUNION: ItemNode = {
  ...BASE_NODE,
  id: 'm-reunion',
  title: 'Go to Charland reunion',
  priority: 'high',
  children: [
    {
      ...BASE_NODE,
      id: 'm-sc1',
      title: 'Reserve rental car',
      parent_id: 'm-reunion',
      due_date: '2099-07-09',
      priority: 'medium',
      children: [REUNION_GRANDCHILD],
    },
    { ...BASE_NODE, id: 'm-sc2', title: 'Confirm the guest list', parent_id: 'm-reunion' },
  ],
};

const FB_ALERTS: ItemNode = {
  ...BASE_NODE,
  id: 'm-fb',
  title: 'Set up Facebook marketplace alerts',
  priority: 'medium',
  children: [
    { ...BASE_NODE, id: 'm-fb1', title: 'Pick search terms', parent_id: 'm-fb' },
    { ...BASE_NODE, id: 'm-fb2', title: 'Set price ceilings', parent_id: 'm-fb' },
    { ...BASE_NODE, id: 'm-fb3', title: 'Enable notifications', parent_id: 'm-fb' },
  ],
};

const LONG_LEAF: ItemNode = {
  ...BASE_NODE,
  id: 'm-long',
  title: 'Update monthly transfer amounts to account for daycare and the new mortgage',
  due_date: '2099-07-12',
  priority: 'high',
};

// The primary ALF-86 evidence: a phone-width list where each top-level task is its own card,
// the expanded card nests its subtasks inside, and every title takes the full width with its
// badges stacked into a footer below. The play fn opens the first card so the snapshot captures
// the nested subtree; the mobile viewport makes the `md:`-gated card styles take effect.
export const MobileCards: Story = {
  // `render` composes its own nodes below, so this arg only satisfies the required `node` prop.
  args: { node: REUNION },
  render: () => (
    <ul aria-label="Tasks" data-testid="tasks-mobile-frame" className={taskListContainerClass}>
      <TaskRow node={REUNION} />
      <TaskRow node={FB_ALERTS} />
      <TaskRow node={LONG_LEAF} />
    </ul>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Open the first card ("Go to Charland reunion") so its subtree renders inside the card.
    const [firstExpand] = canvas.getAllByRole('button', { name: 'Expand subtasks' });
    if (firstExpand) await userEvent.click(firstExpand);
  },
  parameters: {
    visualTest: {
      target: '[data-testid="tasks-mobile-frame"]',
      viewport: { width: 390, height: 844 },
    },
  },
};

// On mobile a row only reserves a leading column when it actually has that control, so titles
// shift left as the chevron and checkbox drop away — a staircase down these three cards:
//   1. a parent (has children + is a task) keeps BOTH the chevron and checkbox columns;
//   2. a childless task drops the chevron column but keeps the checkbox;
//   3. an unclassified inbox item has neither, so its title sits flush against the card edge.
// At md+ each dropped column becomes an invisible spacer again, so titles re-align (unchanged).
export const MobileColumnCollapse: Story = {
  // `render` composes its own nodes below; this arg only satisfies the required `node` prop.
  args: { node: BASE_NODE },
  render: () => (
    <ul aria-label="Tasks" data-testid="tasks-mobile-frame" className={taskListContainerClass}>
      <TaskRow
        node={{
          ...BASE_NODE,
          id: 'mcc-parent',
          title: 'Plan the team offsite',
          children: [
            { ...CHILD_NODE, id: 'mcc-child', parent_id: 'mcc-parent', title: 'Book the venue' },
          ],
        }}
      />
      <TaskRow
        node={{ ...BASE_NODE, id: 'mcc-leaf', title: 'Book the dentist', due_date: '2099-07-12' }}
      />
      <TaskRow
        node={{
          ...BASE_NODE,
          id: 'mcc-unclassified',
          item_type: 'unclassified',
          title: 'Look into weekend hiking trails',
        }}
      />
    </ul>
  ),
  parameters: {
    visualTest: {
      target: '[data-testid="tasks-mobile-frame"]',
      viewport: { width: 390, height: 844 },
    },
  },
};

// A long notes/description preview on a phone-width card clips to a single line with an
// ellipsis rather than spilling the card horizontally (ALF-99). The mobile viewport makes the
// `md:`-gated card layout take effect, where the fix (min-w-0 on the collapse grid item) is
// what keeps the nowrap preview bounded so `truncate` can ellipsize it.
export const MobileNotesTruncate: Story = {
  // `render` composes its own node below; this arg only satisfies the required `node` prop.
  args: { node: BASE_NODE },
  render: () => (
    <ul aria-label="Tasks" data-testid="tasks-mobile-frame" className={taskListContainerClass}>
      <TaskRow
        node={{
          ...BASE_NODE,
          id: 'm-notes',
          title: 'Research daycare options',
          notes:
            'Call the three centres near the office and compare their waitlists, hours, and monthly rates before the tour on Thursday afternoon.',
        }}
      />
    </ul>
  ),
  parameters: {
    visualTest: {
      target: '[data-testid="tasks-mobile-frame"]',
      viewport: { width: 390, height: 844 },
    },
  },
};

// ── ALF-191 — the ⋯ menu's per-type label group ──
//
// Each story opens the menu in its play function so the shape the menu takes for that row type
// is snapshot-covered. `visualTest.target` is `body`, not the default `#storybook-root`: Radix
// portals `DropdownMenuContent` outside the root, so the default target would capture the row
// with no menu at all — green forever, and blind to exactly what these stories are for.

const STORY_EPIC: Epic = {
  id: 'epic-triage',
  project_id: 'project-alf',
  name: 'Inbox triage',
  notes: null,
  ref_number: 140,
  ref: 'ALF-140',
  archived_at: null,
  spec_path: null,
  spec_sha: null,
  refinement_pr_url: null,
  created_at: '2025-01-01T00:00:00Z',
};

const MENU_FOLDERS = [
  { id: 'f1', name: 'Work', created_at: '2025-01-01T00:00:00Z' },
  { id: 'f2', name: 'Home', created_at: '2025-01-02T00:00:00Z' },
];

/** Open the row's ⋯ menu and wait for it to render into its portal. */
async function openRowMenu(canvasElement: HTMLElement): Promise<void> {
  const canvas = within(canvasElement);
  await userEvent.click(canvas.getByRole('button', { name: 'More actions' }));
  await within(document.body).findByRole('menu');
}

const menuStory = {
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await openRowMenu(canvasElement);
  },
  parameters: { visualTest: { target: 'body' }, store: { folders: MENU_FOLDERS } },
};

/** An unclassified row: Classify as… is the whole label group — there is no type yet. */
export const MenuUnclassified: Story = {
  ...menuStory,
  args: { node: { ...BASE_NODE, item_type: 'unclassified', title: 'Ship the inbound webhook' } },
};

/**
 * An undispatched task root: Due date · Priority · Folder, Classify as… still offered alongside
 * them (ALF-253), and Dispatch reading "needs a folder" below.
 */
export const MenuTask: Story = {
  ...menuStory,
  args: { node: { ...BASE_NODE, title: 'Plan the sprint' } },
};

/**
 * A childless code root with no project: Project… above an Epic… that is dimmed and carries its
 * blocker as VISIBLE text — a disabled sub-trigger is `pointer-events-none`, so its tooltip can
 * never be hovered into view.
 */
export const MenuCodeStoryNoProject: Story = {
  ...menuStory,
  args: {
    node: { ...BASE_NODE, item_type: 'code', title: 'Add the retry backoff' },
  },
};

/** The same code story once a project is set: Epic… lights up, listing that project's epics. */
export const MenuCodeStoryWithProject: Story = {
  ...menuStory,
  args: {
    node: {
      ...BASE_NODE,
      item_type: 'code',
      title: 'Add the retry backoff',
      intended_project_id: 'project-alf',
    },
  },
  decorators: [
    (Story) => (
      <CodeProvider
        initialProjects={[STORY_PROJECT]}
        initialEpics={[STORY_EPIC]}
        initialStories={[]}
        initialFinished={['all']}
      >
        <Story />
      </CodeProvider>
    ),
  ],
};

/**
 * A knowledge row with its ⋯ menu and Classify as… open: no label submenus (Due date, Priority
 * and Folder are task-only; Project and Epic code-only), Dispatch live, and Knowledge offered
 * after Task and Code because the wiki is connected — so a wrong guess flips straight back.
 */
export const MenuKnowledge: Story = {
  args: {
    node: {
      ...BASE_NODE,
      item_type: 'knowledge',
      title: 'Spaced repetition works because forgetting is the signal, not the failure',
    },
  },
  parameters: {
    ...menuStory.parameters,
    store: { folders: MENU_FOLDERS, wiki: { writable: true } },
  },
  play: async ({ canvasElement }) => {
    await openRowMenu(canvasElement);
    const body = within(document.body);
    await userEvent.hover(body.getByRole('menuitem', { name: 'Classify as…' }));
    await userEvent.keyboard('{ArrowRight}');
    await body.findByRole('menuitem', { name: 'Knowledge' });
  },
};

// A deeply nested completed item shows every ancestor, oldest → youngest, joined by " > ".
export const CompletedNested: Story = {
  args: {
    node: {
      ...BASE_NODE,
      title: 'Finalize the launch checklist',
      status: 'completed',
      completed_at: '2025-01-02T09:00:00Z',
      parent_id: 'chain-5',
    },
    isCompletedView: true,
  },
  parameters: {
    store: {
      tasks: ANCESTOR_CHAIN,
    },
  },
};
