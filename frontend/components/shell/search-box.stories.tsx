import type { Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { userEvent, within } from 'storybook/test';

import { SearchBox } from '@/components/shell/search-box';
import { stubFetch } from '@/lib/code/stub-fetch';
import { CodeProvider } from '@/lib/stores/code-store';
import { FoldersProvider } from '@/lib/stores/folders-store';
import { SearchProvider, useSearchActions } from '@/lib/stores/search-store';
import { TasksProvider } from '@/lib/stores/tasks-store';
import type { CodeStory, Folder, Item, WikiPageIndexRow } from '@/lib/types';
import { makeWikiPage, toWikiIndexRow } from '@/lib/wiki/fixtures';

const FOLDERS: Folder[] = [
  {
    description: null,
    id: 'f1',
    name: 'Software',
    created_at: '2025-01-01T00:00:00Z',
    sort_order: 1,
  },
];

/** Fixed residency stamp for a seeded FILED item — fixtures pin the clock, never read it. */
const DISPATCHED_AT = '2025-01-02T00:00:00Z';

const task = (overrides: Partial<Item>): Item => ({
  id: 'i1',
  title: 'Task',
  notes: null,
  source_url: null,
  item_type: 'task',
  created_at: '2025-01-01T00:00:00Z',
  raw_capture: null,
  due_date: null,
  due_time: null,
  status: 'active',
  completed_at: null,
  folder_id: null,
  // A fixture with a folder is a filed item, so it defaults to dispatched. `...overrides` lands
  // last, so a fixture can still state `dispatched_at: null` for a foldered Inbox item.
  dispatched_at: overrides.folder_id == null ? null : DISPATCHED_AT,
  parent_id: null,
  occurrence_index: null,
  priority: null,
  recurrence: null,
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
  ...overrides,
});

const TASKS: Item[] = [
  task({ id: 't1', title: 'Build the communication firewall triage UI', folder_id: 'f1' }),
  task({ id: 't2', title: 'Reply to firewall vendor email' }),
];

const STORY: CodeStory = {
  item_id: 's1',
  project_id: 'p1',
  epic_id: 'e1',
  ref_number: 31,
  ref: 'ALF-31',
  factory_state: 'ready_for_dev',
  lane: 'human',
  spec_path: null,
  spec_sha: null,
  refinement_pr_url: null,
  implementation_pr_url: null,
  blocked_reason: null,
  blocked_from: null,
  requires_refinement: true,
  code_created_at: '2025-01-01T00:00:00Z',
  code_updated_at: '2025-01-01T00:00:00Z',
  title: 'Communication Firewall — message triage',
  notes: null,
  source_url: null,
  item_created_at: '2025-01-01T00:00:00Z',
  project_key: 'ALF',
  project_name: 'Alfred',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  epic_name: 'Firewall',
  epic_ref: 'ALF-1',
  epic_archived_at: null,
  epic_spec_path: null,
  created_by_agent: false,
  source_session_id: null,
  priority: 1,
};

const WIKI_PAGES: WikiPageIndexRow[] = [
  toWikiIndexRow(
    makeWikiPage('wiki/concepts/firewall-triage.md', {
      title: 'Firewall triage',
      summary: 'How incoming messages are screened before they reach the Inbox.',
    }),
  ),
];

/** Seed the live query so the anchored dropdown renders with mixed results for the snapshot. */
function SeedQuery({ query }: { query: string }) {
  const { setQuery } = useSearchActions();
  React.useEffect(() => {
    setQuery(query);
  }, [setQuery, query]);
  return null;
}

const meta = {
  title: 'Shell/SearchBox',
  component: SearchBox,
  parameters: {
    layout: 'fullscreen',
    // The results panel is portaled to <body>, so capture the whole page, not just the field.
    visualTest: { target: 'body' },
    // The global preview decorator already mounts WikiProvider, seeded from `store.wiki` here —
    // no private WikiProvider needed in this file's own decorators below.
    store: { wiki: { pages: WIKI_PAGES } },
  },
  decorators: [
    (Story) => (
      <FoldersProvider initialFolders={FOLDERS}>
        <TasksProvider initialTasks={TASKS}>
          <CodeProvider
            initialProjects={[]}
            initialEpics={[]}
            initialStories={[STORY]}
            initialFinished={['all']}
          >
            <SearchProvider>
              <SeedQuery query="firewall" />
              <div className="h-[420px] w-[760px] bg-background p-3">
                <Story />
              </div>
            </SearchProvider>
          </CodeProvider>
        </TasksProvider>
      </FoldersProvider>
    ),
  ],
  args: { className: 'w-[420px]' },
} satisfies Meta<typeof SearchBox>;

export default meta;

type Story = StoryObj<typeof meta>;

/** The top-bar field with its open results dropdown showing mixed Tasks + Stories + Wiki matches. */
export const OpenWithResults: Story = {};

/** "Show completed" ticked with the finished stories not read yet, or the read refused. */
function unreadHistory(outcome: 'pending' | 'failed') {
  return function UnreadSearch(Story: React.ComponentType) {
    stubFetch(outcome);
    return (
      <CodeProvider initialProjects={[]} initialEpics={[]} initialStories={[STORY]}>
        <SearchProvider>
          <SeedQuery query="firewall" />
          <div className="h-[420px] w-[760px] bg-background p-3">
            <Story />
          </div>
        </SearchProvider>
      </CodeProvider>
    );
  };
}

async function showCompleted({ canvasElement }: { canvasElement: HTMLElement }) {
  const page = within(canvasElement.ownerDocument.body);
  await userEvent.click(await page.findByRole('checkbox', { name: 'Show completed' }));
}

/** The matches already held, then a line saying the finished stories are still coming. */
export const HistoryLoading: Story = {
  decorators: [unreadHistory('pending')],
  play: showCompleted,
};

/** The read failed, with "Try again" under the matches. */
export const HistoryFailed: Story = {
  decorators: [unreadHistory('failed')],
  play: showCompleted,
};
