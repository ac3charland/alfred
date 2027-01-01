import type { Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';

import { isFinished } from '@/lib/code/finished';
import { stubFetch } from '@/lib/code/stub-fetch';
import { CodeProvider } from '@/lib/stores/code-store';
import type { CodeItem, CodeStory, Epic, Project } from '@/lib/types';

import { Board } from './board';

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
  ref_seq: 12,
  created_at: '2025-01-01T00:00:00Z',
};

const EPICS: Epic[] = [
  {
    id: 'e1',
    project_id: 'p1',
    name: 'Communication Firewall',
    notes: null,
    ref_number: 1,
    ref: 'ALF-1',
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    created_at: '2025-01-01T00:00:00Z',
  },
  {
    id: 'e2',
    project_id: 'p1',
    name: 'Capture Pipeline',
    notes: null,
    ref_number: 2,
    ref: 'ALF-2',
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    created_at: '2025-01-02T00:00:00Z',
  },
];

function story(
  itemId: string,
  epicId: string,
  ref: string,
  title: string,
  factoryState: CodeStory['factory_state'],
): CodeStory {
  return {
    item_id: itemId,
    project_id: 'p1',
    epic_id: epicId,
    ref_number: Number(ref.split('-', 2)[1]),
    ref,
    factory_state: factoryState,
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
    title,
    notes: null,
    source_url: null,
    item_created_at: '2025-01-01T00:00:00Z',
    project_key: 'ALF',
    project_name: 'Alfred',
    repo_owner: 'ac3charland',
    repo_name: 'alfred',
    epic_name: epicId === 'e1' ? 'Communication Firewall' : 'Capture Pipeline',
    epic_ref: epicId === 'e1' ? 'ALF-1' : 'ALF-2',
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority: 1,
  };
}

const STORIES: CodeStory[] = [
  story('i1', 'e1', 'ALF-3', 'Draft the spec for the inbound filter', 'needs_refinement'),
  story('i2', 'e1', 'ALF-4', 'Refine the routing rules', 'in_refinement'),
  story('i3', 'e1', 'ALF-5', 'Implement the allow-list parser', 'in_development'),
  story('i4', 'e1', 'ALF-6', 'Add the digest summary', 'done'),
  story('i5', 'e2', 'ALF-7', 'Capture box keyboard focus', 'ready_for_dev'),
  story('i6', 'e2', 'ALF-8', 'Voice capture endpoint', 'ready_for_review'),
];

const meta = {
  title: 'Code/Board',
  component: Board,
  parameters: {
    layout: 'fullscreen',
    // The board is wide; capture a fixed-width frame so the snapshot is deterministic.
    visualTest: { target: '[data-testid="board-frame"]' },
  },
  decorators: [
    (Story) => (
      <CodeProvider
        initialProjects={[PROJECT]}
        initialEpics={EPICS}
        initialStories={STORIES}
        initialFinished={['all']}
      >
        <div data-testid="board-frame" className="w-[1100px] bg-background">
          <Story />
        </div>
      </CodeProvider>
    ),
  ],
  args: { projectId: 'p1' },
} satisfies Meta<typeof Board>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A seeded project board: two epics, each expanded into its happy-path swimlanes. The
 * project has no description yet, so the header carries the placeholder that advertises it.
 */
export const Seeded: Story = {};

/** The same board once the project has been described — the line reads as prose, capped in width. */
export const WithDescription: Story = {
  decorators: [
    (Story) => (
      <CodeProvider
        initialProjects={[
          {
            ...PROJECT,
            description:
              'My personal capture-first task system — Next.js on Vercel, Cloudflare Workers, Supabase. Anything about alfred itself belongs here.',
          },
        ]}
        initialEpics={EPICS}
        initialStories={STORIES}
        initialFinished={['all']}
      >
        <div data-testid="board-frame" className="w-[1100px] bg-background">
          <Story />
        </div>
      </CodeProvider>
    ),
  ],
};

// ── Blocked stories in place (ALF-136) ──────────────────────────────────────────
// Blocked work is always on the board — no toggle — sitting in the lane it was blocked from,
// with the epic header badging how many the epic holds.
const BLOCKED_STORIES: CodeStory[] = [
  ...STORIES,
  {
    ...story('i7', 'e1', 'ALF-9', 'Upstream API contract unresolved', 'blocked'),
    blocked_from: 'in_development',
    blocked_reason: 'waiting on the vendor',
  },
  {
    ...story('i8', 'e1', 'ALF-10', 'Flaky snapshot on the digest view', 'blocked'),
    blocked_from: 'ready_for_review',
  },
];

/**
 * Two blocked stories sitting in their own lanes (In Development, Ready for Review) with the
 * amber card treatment, and a "2 blocked" badge on the epic header.
 */
export const WithBlockedStories: Story = {
  decorators: [
    (StoryComponent) => (
      <CodeProvider
        initialProjects={[PROJECT]}
        initialEpics={EPICS.slice(0, 1)}
        initialStories={BLOCKED_STORIES}
        initialFinished={['all']}
      >
        <div data-testid="board-frame" className="w-[1100px] bg-background">
          <StoryComponent />
        </div>
      </CodeProvider>
    ),
  ],
};

// ── Agent review ───────────────────────────────────────────────────────────────
/** One story in each of the lanes either side of Agent Review, each review-stage PR recorded. */
const AGENT_REVIEW_STORIES: CodeStory[] = [
  story('i10', 'e1', 'ALF-302', 'Inline subtask rows', 'in_development'),
  {
    ...story('i11', 'e1', 'ALF-301', 'Snooze from the card menu', 'in_agent_review'),
    implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/63',
  },
  {
    ...story('i12', 'e1', 'ALF-298', 'Telegram digest pause', 'ready_for_review'),
    implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/62',
  },
];

/**
 * A story whose agent is still reviewing its own PR waits in **Agent Review**, between In
 * Development and Ready for Review. Both review-stage stories have a PR on record, but only the
 * ready one carries the **Review PR** chip. The frame is wide enough to show every lane.
 */
export const AgentReview: Story = {
  // Its own target: the meta decorator wraps this one, and its 1100px frame would clip the lane.
  parameters: {
    visualTest: {
      target: '[data-testid="board-wide-frame"]',
      viewport: { width: 1840, height: 600 },
    },
  },
  decorators: [
    (StoryComponent) => (
      <CodeProvider
        initialProjects={[PROJECT]}
        initialEpics={EPICS.slice(0, 1)}
        initialStories={AGENT_REVIEW_STORIES}
        initialFinished={['all']}
      >
        <div data-testid="board-wide-frame" className="w-[1840px] bg-background">
          <StoryComponent />
        </div>
      </CodeProvider>
    ),
  ],
};

// ── Realtime swimlane move (ALF-41) ─────────────────────────────────────────────
// One epic with a single story sitting in "In Refinement". The Worker (a non-browser
// writer) advances it to "Ready for Dev"; the open board reflects that live with no reload.
const REALTIME_EPIC: Epic[] = EPICS.slice(0, 1);
const REALTIME_STORY: CodeStory[] = [
  story('i9', 'e1', 'ALF-41', 'Realtime swimlane updates', 'in_refinement'),
];

/** The out-of-band `code_items` UPDATE the Worker writes (the "second writer"). */
const MOVED_SIDECAR: CodeItem = {
  item_id: 'i9',
  project_id: 'p1',
  epic_id: 'e1',
  ref_number: 41,
  ref: 'ALF-41',
  factory_state: 'ready_for_dev',
  lane: 'human',
  spec_path: null,
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  implementation_pr_url: null,
  blocked_reason: null,
  blocked_from: null,
  requires_refinement: true,
  created_at: '2025-01-01T00:00:00Z',
  done_at: null,
  updated_at: '2026-06-22T00:00:00Z',
  priority: 1,
  priority_rev: 0,
};

/**
 * Fire the simulated Worker write once mounted. Deferred a tick so it lands AFTER the
 * CodeProvider's subscription effect has registered its handler (the Storybook supabase
 * mock routes `emitCodeItemsUpdate` to it).
 */
function EmitWorkerMove() {
  React.useEffect(() => {
    const id = setTimeout(() => {
      (globalThis as { emitCodeItemsUpdate?: (row: CodeItem) => void }).emitCodeItemsUpdate?.(
        MOVED_SIDECAR,
      );
    }, 50);
    return () => {
      clearTimeout(id);
    };
  }, []);
  return null;
}

function realtimeDecorator(emit: boolean) {
  return function Decorator(StoryComponent: React.ComponentType) {
    return (
      <CodeProvider
        initialProjects={[PROJECT]}
        initialEpics={REALTIME_EPIC}
        initialStories={REALTIME_STORY}
        initialFinished={['all']}
      >
        <div data-testid="board-frame" className="w-[1100px] bg-background">
          <StoryComponent />
        </div>
        {emit ? <EmitWorkerMove /> : null}
      </CodeProvider>
    );
  };
}

/** Before: ALF-41 sits in the "In Refinement" swimlane. */
export const RealtimeMoveBefore: Story = {
  parameters: { visualTest: null },
  decorators: [realtimeDecorator(false)],
};

/** After: an out-of-band `code_items` UPDATE moved ALF-41 to "Ready for Dev" — no reload. */
export const RealtimeMoveAfter: Story = {
  parameters: { visualTest: null },
  decorators: [realtimeDecorator(true)],
};

/**
 * The seeded board at a phone viewport (390×844): the same two epics and their swimlanes in a
 * phone-width frame, so the `md:`-gated spacing collapses and the lanes/cards reflow for mobile.
 */
export const MobileBoard: Story = {
  // The meta decorator already supplies the CodeProvider + seed data; only the phone-width
  // frame is story-specific. (It nests inside the meta's desktop frame, which sits off-crop.)
  decorators: [
    (Story) => (
      <div data-testid="board-mobile-frame" className="w-[390px] bg-background">
        <Story />
      </div>
    ),
  ],
  parameters: {
    visualTest: {
      target: '[data-testid="board-mobile-frame"]',
      viewport: { width: 390, height: 844 },
    },
  },
};

/** Board with one archived epic — the "Show archived" toggle reveals it. */
export const WithArchivedEpic: Story = {
  decorators: [
    (Story) => {
      const epics = EPICS.map((epic) =>
        epic.id === 'e2' ? { ...epic, archived_at: '2026-01-15T00:00:00Z' } : epic,
      );
      return (
        <CodeProvider
          initialProjects={[PROJECT]}
          initialEpics={epics}
          initialStories={STORIES}
          initialFinished={['all']}
        >
          <div data-testid="board-frame" className="w-[1100px] bg-background">
            <Story />
          </div>
        </CodeProvider>
      );
    },
  ],
};

/** The project's finished stories not read yet, or the read refused. */
function unreadHistory(outcome: 'pending' | 'failed') {
  return function UnreadBoard(Story: React.ComponentType) {
    stubFetch(outcome);
    return (
      <CodeProvider
        initialProjects={[PROJECT]}
        initialEpics={EPICS}
        initialStories={STORIES.filter((story) => !isFinished(story.factory_state))}
      >
        <div data-testid="board-frame" className="w-[1100px] bg-background">
          <Story />
        </div>
      </CodeProvider>
    );
  };
}

/** A first visit: the open lanes are there at once, and the Done lane holds places. */
export const HistoryLoading: Story = { decorators: [unreadHistory('pending')] };

/** The read failed: one line says so above the epics, and the Done lane reads "Not loaded". */
export const HistoryFailed: Story = { decorators: [unreadHistory('failed')] };
