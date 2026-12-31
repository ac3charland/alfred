'use client';

import { ClaudeBadge } from '@/components/atoms/claude-badge';
import { ClickableCard } from '@/components/atoms/clickable-card';
import { LaunchButton } from '@/components/atoms/launch-button';
import { ReviewPrChip } from '@/components/atoms/review-pr-chip';
import { StoryRef } from '@/components/atoms/story-ref';
import { StoryKindBadge } from '@/components/code/story-kind-badge';
import { type LaunchPhase, launchPhasesFor } from '@/lib/code/launch';
import type { ProjectColor } from '@/lib/code/project-color';
import { reviewPrUrlFor } from '@/lib/code/review-pr';
import { dragSurfaceProperty } from '@/lib/dnd/pointer-sensor';
import { isEscapeState } from '@/lib/stores/code-store';
import type { CodeStory } from '@/lib/types';
import { cn } from '@/lib/utils';

export interface StoryCardProperties {
  /** The flattened code-story row to render. */
  story: CodeStory;
  /** The story's project colour, which tints its ref — resolved once by the board (`projectColorFor`). */
  projectColor: ProjectColor;
  /**
   * Invoked when the card body is activated (click / Enter / Space) — opens the detail modal.
   * Optional so the card renders standalone.
   */
  onOpen?: (story: CodeStory) => void;
  /**
   * The human launch: open a prefilled Claude Code tab for this story's phase. Wired
   * to the store's `openClaudeSession` by the board; the detail modal passes the same handler.
   * Optional so the card renders standalone (the launch button then no-ops).
   */
  onOpenSession?: (story: CodeStory, phase: LaunchPhase) => void | Promise<void>;
}

/**
 * A single story on the board: a compact card showing its **ref** — tinted with the project's
 * colour, as the ProjectNav icon and the backlog badge are — and **title**, plus the
 * **phase-appropriate "Open Claude Code" actions** when any apply — *Refine* + the subordinate
 * *Skip to Development* in `needs_refinement`, *Implement* in `ready_for_dev`, hidden in every
 * other state (one `LaunchButton` per phase `launchPhasesFor` returns). A **spike** story carries
 * a muted *Spike* badge after its ref and offers exactly one action, *Run spike in Claude Code*,
 * from either pre-work state.
 *
 * In the two review states it instead grows a **Review PR** chip linking to the open PR the
 * human must review (`reviewPrUrlFor`) — `in_refinement` → the spec PR, `ready_for_review` →
 * the implementation PR — but only once that PR url is recorded on the row.
 *
 * The card body is an activatable control (opens the detail modal). A `blocked`/
 * `abandoned` story gets a distinct treatment (amber/red edge + a state tag) so it reads as
 * off the happy path even when surfaced via the escape filter.
 */
export function StoryCard({ story, projectColor, onOpen, onOpenSession }: StoryCardProperties) {
  const escape = isEscapeState(story.factory_state);
  const blocked = story.factory_state === 'blocked';
  const phases = launchPhasesFor(story);
  const reviewPrUrl = reviewPrUrlFor(story);

  return (
    <div
      className={cn(
        'group/card w-full rounded-lg border bg-surface transition-colors duration-100 motion-reduce:transition-none',
        'focus-within:ring-2 focus-within:ring-accent-blue focus-within:ring-offset-1 focus-within:ring-offset-background',
        escape
          ? blocked
            ? 'border-l-2 border-l-amber-500/80 border-border hover:border-amber-500'
            : 'border-l-2 border-l-destructive/70 border-border hover:border-destructive'
          : 'border-border hover:border-accent-teal/50',
      )}
    >
      <ClickableCard
        onClick={() => onOpen?.(story)}
        data-factory-state={story.factory_state ?? undefined}
        // The card body is a button covering nearly the whole card, so on the board it doubles
        // as the surface a lane drag lifts from (the sensors otherwise refuse to start a drag
        // from a control). A press that stays put still opens the modal; only one that travels
        // past the activation distance becomes a drag. See the dnd-kit skill.
        {...dragSurfaceProperty}
        aria-label={`Open ${story.ref ?? ''} ${story.title ?? ''}`}
        className="px-3 py-2"
      >
        <span className="flex items-center gap-2">
          <StoryRef color={projectColor} className="text-xs">
            {story.ref}
          </StoryRef>
          <StoryKindBadge story={story} />
          {story.created_by_agent === true && <ClaudeBadge />}
          {escape ? (
            <span
              className={cn(
                'ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wide',
                blocked ? 'bg-amber-500/15 text-amber-400' : 'bg-destructive/15 text-destructive',
              )}
            >
              {blocked ? 'Blocked' : 'Abandoned'}
            </span>
          ) : null}
        </span>
        <span className="mt-1 line-clamp-2 block text-sm text-foreground touch:[display:-webkit-box] touch:[overflow-wrap:anywhere]">
          {story.title}
        </span>
      </ClickableCard>
      {phases.length > 0 || reviewPrUrl !== null ? (
        <div className="flex flex-wrap gap-1.5 px-3 pb-2 touch:gap-2">
          {phases.map((phase) => (
            <LaunchButton
              key={phase}
              story={story}
              phase={phase}
              onOpenSession={onOpenSession}
              variant="chip"
            />
          ))}
          {reviewPrUrl === null ? null : <ReviewPrChip url={reviewPrUrl} />}
        </div>
      ) : null}
    </div>
  );
}
