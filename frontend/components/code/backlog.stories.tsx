import type { Meta, StoryObj } from '@storybook/nextjs';
import * as React from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { isFinished } from '@/lib/code/finished';
import { stubFetch } from '@/lib/code/stub-fetch';
import { CodeProvider } from '@/lib/stores/code-store';
import type { CodeStory, Epic, Project } from '@/lib/types';

import { Backlog } from './backlog';

const PROJECTS: Project[] = [
  {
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
  },
  {
    color: null,
    description: null,
    cloud_environment: null,
    exclude_from_pr_ratio: false,
    id: 'p2',
    name: 'Relay',
    key: 'RLP',
    repo_owner: 'ac3charland',
    repo_name: 'relay',
    github_url: null,
    ref_seq: 4,
    created_at: '2025-01-02T00:00:00Z',
  },
];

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
    project_id: 'p2',
    name: 'Newsletter Reader',
    notes: null,
    ref_number: 1,
    ref: 'RLP-1',
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    created_at: '2025-01-02T00:00:00Z',
  },
];

function story(
  itemId: string,
  projectIndex: 0 | 1,
  ref: string,
  title: string,
  factoryState: CodeStory['factory_state'],
  priority: number,
): CodeStory {
  const project = PROJECTS[projectIndex];
  const epic = EPICS[projectIndex];
  return {
    item_id: itemId,
    project_id: project?.id ?? 'p1',
    epic_id: epic?.id ?? 'e1',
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
    project_key: project?.key ?? 'ALF',
    project_name: project?.name ?? 'Alfred',
    repo_owner: 'ac3charland',
    repo_name: project?.repo_name ?? 'alfred',
    epic_name: epic?.name ?? 'Epic',
    epic_ref: epic?.ref ?? 'ALF-1',
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority,
  };
}

// A cross-project, mixed-state backlog ranked by priority (lower = higher).
const STORIES: CodeStory[] = [
  story('i1', 0, 'ALF-3', 'Draft the spec for the inbound filter', 'needs_refinement', 1),
  story('i2', 1, 'RLP-2', 'Extract novel insights from a newsletter', 'in_refinement', 2),
  story('i3', 0, 'ALF-5', 'Implement the allow-list parser', 'in_development', 3),
  story('i4', 1, 'RLP-3', 'Build the digest summary layer', 'ready_for_dev', 4),
  story('i5', 0, 'ALF-6', 'Verify the webhook HMAC signature', 'blocked', 5),
  story('i6', 0, 'ALF-7', 'Add the ranked triage UI', 'ready_for_review', 6),
];

// Five projects — one per palette colour — to show the full round-robin (blue, amber, green, red,
// teal) on the Backlog badges. `[name, key, repo, state, title]`, in creation order.
const PALETTE_SEED: [string, string, string, CodeStory['factory_state'], string][] = [
  ['Alfred', 'ALF', 'alfred', 'needs_refinement', 'Draft the inbound-filter spec'],
  ['Relay', 'RLP', 'relay', 'in_refinement', 'Extract novel newsletter insights'],
  ['Beacon', 'BCN', 'beacon', 'ready_for_dev', 'Wire the alerting webhook'],
  ['Corral', 'COR', 'corral', 'in_development', 'Build the weekly roundup view'],
  ['Drift', 'DRF', 'drift', 'ready_for_review', 'Tune the ranking model'],
];

const PALETTE = PALETTE_SEED.map(([name, key, repo, factoryState, title], index) => {
  const createdAt = `2025-02-0${String(index + 1)}T00:00:00Z`;
  const project: Project = {
    color: null,
    description: null,
    cloud_environment: null,
    exclude_from_pr_ratio: false,
    id: `pp${String(index + 1)}`,
    name,
    key,
    repo_owner: 'ac3charland',
    repo_name: repo,
    github_url: null,
    ref_seq: 0,
    created_at: createdAt,
  };
  const epic: Epic = {
    id: `pe${String(index + 1)}`,
    project_id: project.id,
    name: `${name} epic`,
    notes: null,
    ref_number: 1,
    ref: `${key}-1`,
    archived_at: null,
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    created_at: createdAt,
  };
  const codeStory: CodeStory = {
    item_id: `ps${String(index + 1)}`,
    project_id: project.id,
    epic_id: epic.id,
    ref_number: index + 2,
    ref: `${key}-${String(index + 2)}`,
    factory_state: factoryState,
    lane: 'human',
    spec_path: null,
    spec_sha: null,
    refinement_pr_url: null,
    implementation_pr_url: null,
    blocked_reason: null,
    blocked_from: null,
    requires_refinement: true,
    code_created_at: createdAt,
    code_updated_at: createdAt,
    title,
    notes: null,
    source_url: null,
    item_created_at: createdAt,
    project_key: key,
    project_name: name,
    repo_owner: 'ac3charland',
    repo_name: repo,
    epic_name: epic.name,
    epic_ref: epic.ref,
    epic_archived_at: null,
    epic_spec_path: null,
    created_by_agent: false,
    source_session_id: null,
    priority: index + 1,
  };
  return { project, epic, codeStory };
});

const PALETTE_PROJECTS = PALETTE.map((row) => row.project);
const PALETTE_EPICS = PALETTE.map((row) => row.epic);
const PALETTE_STORIES = PALETTE.map((row) => row.codeStory);

/**
 * The Backlog mounts the PR-ratio card, which fetches on mount. These stories are about the
 * story list, so answer 501 ("not configured on this deployment") — the card then renders
 * nothing at all, exactly as it does in local dev, and the snapshots stay about the list.
 * `Code/PrRatio` owns the card's own states.
 */
function stubPrRatioUnconfigured(Story: React.ComponentType) {
  globalThis.fetch = (() =>
    Promise.resolve({
      ok: false,
      status: 501,
      json: () => Promise.resolve({ error: 'PR ratio is not configured' }),
      text: () => Promise.resolve('{"error":"PR ratio is not configured"}'),
    })) as unknown as typeof fetch;
  return <Story />;
}

const meta = {
  title: 'Code/Backlog',
  component: Backlog,
  parameters: {
    layout: 'fullscreen',
    visualTest: { target: '[data-testid="backlog-frame"]' },
  },
  decorators: [
    stubPrRatioUnconfigured,
    (Story) => (
      <CodeProvider
        initialProjects={PROJECTS}
        initialEpics={EPICS}
        initialStories={STORIES}
        initialFinished={['all']}
      >
        <div data-testid="backlog-frame" className="w-[900px] bg-background">
          <Story />
        </div>
      </CodeProvider>
    ),
  ],
} satisfies Meta<typeof Backlog>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The cross-project Backlog: every outstanding story ranked by global priority, each row with
 * its ref, title, project + epic badges, a full-state status chip, and the up/down chevrons. The
 * first row's Up and the last row's Down are disabled (the ends of the order).
 */
export const Seeded: Story = {};

/**
 * The Backlog narrowed with **Filter by project** (ALF-156): the menu rests with nothing checked,
 * and the play function checks *Alfred* — one tap to see just that project (ALF-201), leaving the
 * Relay stories out and the trigger highlighted teal with its count. The remaining rows keep their
 * global priority ranking — the filter hides work, it never re-ranks it.
 */
export const ProjectFiltered: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: /filter by project/i }));
    // The menu is portal-rendered outside the canvas, and Radix sets pointer-events:none on the
    // body while it's open — so find it on the body and drive it by keyboard.
    const menu = await within(document.body).findByRole('menu');
    await expect(
      within(menu).getByRole('menuitemcheckbox', { name: 'Alfred' }),
    ).toBeInTheDocument();
    // 1st option = Alfred (projects list in creation order), then close the menu again.
    await userEvent.keyboard('[ArrowDown][Enter][Escape]');
    await waitFor(async () => {
      await expect(canvas.queryByText('RLP-2')).not.toBeInTheDocument();
    });
  },
};

/**
 * One project per palette colour, so the full round-robin shows at once: the badges read
 * **blue · amber · green · red · teal** down the list (project creation order). A nested
 * `CodeProvider` re-seeds this story with the five-project dataset.
 */
export const AllProjectColours: Story = {
  decorators: [
    (Story) => (
      <CodeProvider
        initialProjects={PALETTE_PROJECTS}
        initialEpics={PALETTE_EPICS}
        initialStories={PALETTE_STORIES}
        initialFinished={['all']}
      >
        <Story />
      </CodeProvider>
    ),
  ],
};

/**
 * The ALF-86 mobile backlog: at a phone width each row gives its ref + full title its own line
 * (no more "Disabl…" truncation), drops the project / epic / status badges into a footer below,
 * and folds the reorder buttons into one menu. Rendered in a phone-width frame at a
 * mobile viewport so the `md:` / `touch:` restructure takes effect; the crop targets that frame.
 */
export const MobileRows: Story = {
  decorators: [
    (Story) => (
      <div data-testid="backlog-mobile-frame" className="w-[390px] bg-background">
        <Story />
      </div>
    ),
  ],
  parameters: {
    visualTest: {
      target: '[data-testid="backlog-mobile-frame"]',
      viewport: { width: 390, height: 844 },
    },
  },
};

/** The Done status ticked before any finished story has been read. */
function unreadHistory(outcome: 'pending' | 'failed') {
  return function UnreadBacklog(Story: React.ComponentType) {
    stubFetch(outcome);
    return (
      <CodeProvider
        initialProjects={PROJECTS}
        initialEpics={EPICS}
        initialStories={STORIES.filter((story) => !isFinished(story.factory_state))}
      >
        <div data-testid="backlog-frame" className="w-[900px] bg-background">
          <Story />
        </div>
      </CodeProvider>
    );
  };
}

async function tickDone({ canvasElement }: { canvasElement: HTMLElement }) {
  const page = within(canvasElement.ownerDocument.body);
  await userEvent.click(page.getByRole('button', { name: /status/i }));
  await userEvent.click(await page.findByRole('menuitemcheckbox', { name: 'Done' }));
  await userEvent.keyboard('{Escape}');
}

/** Placeholder rows stand under the open ones while the finished stories are read. */
export const HistoryLoading: Story = { decorators: [unreadHistory('pending')], play: tickDone };

/** The read failed: the open rows stay, with the error and "Try again" below them. */
export const HistoryFailed: Story = { decorators: [unreadHistory('failed')], play: tickDone };
