import type { Meta, StoryObj } from '@storybook/nextjs';

import { VISUAL_TARGET, withVisualFrame } from '@/components/atoms/visual-test';
import { PROJECT_COLORS } from '@/lib/code/project-color';
import type { CodeStory } from '@/lib/types';

import { StoryCard } from './story-card';

const BASE_STORY: CodeStory = {
  item_id: 'i1',
  project_id: 'p1',
  epic_id: 'e1',
  ref_number: 42,
  ref: 'ALF-42',
  factory_state: 'needs_refinement',
  lane: 'human',
  spec_path: null,
  spec_sha: null,
  spec_markdown: null,
  refinement_pr_url: null,
  implementation_pr_url: null,
  blocked_reason: null,
  blocked_from: null,
  requires_refinement: true,
  code_created_at: '2025-01-01T00:00:00Z',
  code_updated_at: '2025-01-01T00:00:00Z',
  title: 'Verify the GitHub webhook HMAC signature',
  notes: null,
  source_url: null,
  item_created_at: '2025-01-01T00:00:00Z',
  project_key: 'ALF',
  project_name: 'Alfred',
  repo_owner: 'ac3charland',
  repo_name: 'alfred',
  epic_name: 'Communication Firewall',
  epic_ref: 'ALF-1',
  epic_archived_at: null,
  epic_spec_path: null,
  created_by_agent: false,
  source_session_id: null,
  priority: 1,
};

const meta = {
  title: 'Code/StoryCard',
  component: StoryCard,
  tags: ['autodocs'],
  decorators: [withVisualFrame],
  parameters: { visualTest: { target: VISUAL_TARGET } },
  // A no-op launch handler so the launch button renders and is clickable in the gallery.
  args: { story: BASE_STORY, projectColor: 'teal', onOpenSession: () => {} },
} satisfies Meta<typeof StoryCard>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * A `needs_refinement` story: ref + title + the phase-appropriate **Refine in Claude Code**
 * launch button. This is the default board treatment for a freshly-gated story.
 */
export const Default: Story = {};

/**
 * One card per palette colour: the ref takes its project's colour — blue, amber, green, red, teal
 * — while the title stays neutral, so a card reads as belonging to its project at a glance.
 */
export const ProjectColors: Story = {
  render: (args) => (
    <div className="flex w-72 flex-col gap-2">
      {PROJECT_COLORS.map((color, index) => (
        <StoryCard
          key={color}
          {...args}
          projectColor={color}
          story={{ ...args.story, ref: `ALF-${String(50 + index)}` }}
        />
      ))}
    </div>
  ),
};

/**
 * A `ready_for_dev` story (its refinement PR merged): the launch button switches to
 * **Implement in Claude Code**.
 */
export const ReadyForDev: Story = {
  args: { story: { ...BASE_STORY, factory_state: 'ready_for_dev', ref: 'ALF-45' } },
};

/**
 * An `in_refinement` story: a Claude Code session is already running, so NO launch button
 * applies — the card is just ref + title until the webhook advances it.
 */
export const InRefinement: Story = {
  args: { story: { ...BASE_STORY, factory_state: 'in_refinement', ref: 'ALF-46' } },
};

/**
 * An `in_refinement` story whose spec PR is open: the card grows a **Review PR** chip linking
 * to `refinement_pr_url`, so a reviewer can jump to the spec PR straight from the board.
 */
export const InRefinementWithPr: Story = {
  args: {
    story: {
      ...BASE_STORY,
      factory_state: 'in_refinement',
      ref: 'ALF-46',
      refinement_pr_url: 'https://github.com/ac3charland/alfred/pull/61',
    },
  },
};

/**
 * A `ready_for_review` story whose implementation PR is open: the **Review PR** chip links to
 * `implementation_pr_url`.
 */
export const ReadyForReviewWithPr: Story = {
  args: {
    story: {
      ...BASE_STORY,
      factory_state: 'ready_for_review',
      ref: 'ALF-47',
      title: 'Inline detail panel with auto-saving chip pickers',
      implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/62',
    },
  },
};

/**
 * A **spike** story in `needs_refinement` — classified by its `Spike: ` title prefix. It carries
 * the muted **Spike** badge after the ref and offers exactly ONE launch chip, **Run spike in
 * Claude Code**: neither *Refine* nor *Skip to Development* is the session a spike wants.
 */
export const Spike: Story = {
  args: {
    story: {
      ...BASE_STORY,
      ref: 'ALF-48',
      title: 'Spike: outbound notifications via Telegram',
    },
  },
};

/**
 * The same spike once its findings PR is open: the badge persists into `ready_for_review`, the
 * **Review PR** chip links the spike PR (recorded in `implementation_pr_url`, so no change to
 * the chip), and nothing is offered to launch.
 */
export const SpikeReadyForReview: Story = {
  args: {
    story: {
      ...BASE_STORY,
      factory_state: 'ready_for_review',
      ref: 'ALF-48',
      title: 'Spike: outbound notifications via Telegram',
      implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/63',
    },
  },
};

/**
 * A **bug** story in `needs_refinement` — classified by its `Bug: ` title prefix. Same shape as
 * the spike: one badge after the ref, one launch chip, **Fix bug in Claude Code**. The badge is
 * the muted-RED outline, so the two kinds read as one family differing only in hue.
 */
export const Bug: Story = {
  args: {
    story: {
      ...BASE_STORY,
      ref: 'ALF-49',
      title: 'Bug: the capture box keeps its draft after submit',
    },
  },
};

/**
 * The same bug once its fix PR is open: the badge persists into `ready_for_review`, the **Review
 * PR** chip links the fix PR (recorded in `implementation_pr_url` — a bug PR *is* an
 * implementation PR), and nothing is offered to launch.
 */
export const BugReadyForReview: Story = {
  args: {
    story: {
      ...BASE_STORY,
      factory_state: 'ready_for_review',
      ref: 'ALF-49',
      title: 'Bug: the capture box keeps its draft after submit',
      implementation_pr_url: 'https://github.com/ac3charland/alfred/pull/64',
    },
  },
};

/** A bug a Claude session filed: the muted **Claude** badge follows its kind. */
export const FiledByClaude: Story = {
  args: {
    story: {
      ...BASE_STORY,
      ref: 'ALF-51',
      title: 'Bug: the weekly digest lists a completed task twice',
      created_by_agent: true,
      source_session_id: 'session_01Filed',
    },
  },
};

/** A blocked story: amber edge + a Blocked tag, surfaced via the board's filter toggle. */
export const Blocked: Story = {
  args: { story: { ...BASE_STORY, factory_state: 'blocked', ref: 'ALF-43' } },
};

/** An abandoned story: a red edge + an Abandoned tag. */
export const Abandoned: Story = {
  args: { story: { ...BASE_STORY, factory_state: 'abandoned', ref: 'ALF-44' } },
};
