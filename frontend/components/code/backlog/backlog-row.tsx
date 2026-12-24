'use client';

import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
} from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/atoms/badge';
import { IconButton } from '@/components/atoms/icon-button';
import { StoryRef } from '@/components/atoms/story-ref';
import { StateChip } from '@/components/code/state-chip';
import { ViewLink } from '@/components/tasks/view-link';
import { storyBoardHref } from '@/lib/code/board-links';
import { type ProjectColor, projectBadgeClasses } from '@/lib/code/project-color';
import type { CodeStory } from '@/lib/types';

export interface BacklogRowProperties {
  /** The ranked story to render. */
  story: CodeStory;
  /** The story's project colour (ALF-50), resolved by the Backlog from the project order. */
  projectColor: ProjectColor;
  /** The visible neighbour above (the Up swap target), or null at the top — Up is disabled. */
  prevRef: string | null;
  /** The visible neighbour below (the Down swap target), or null at the bottom — Down disabled. */
  nextRef: string | null;
  /** True when this story already ranks best within its own project — disables "to top of project". */
  isProjectTop: boolean;
  /** True when this story already ranks worst within its own project — disables "to bottom of project". */
  isProjectBottom: boolean;
  /** True when this story already leads the whole Backlog — disables "to top of list". */
  isBacklogTop: boolean;
  /** True when this story already trails the whole Backlog — disables "to bottom of list". */
  isBacklogBottom: boolean;
  /** Swap with a visible neighbour (the store's `reorderStory`). */
  reorder: (ref: string, neighbourRef: string) => void;
  /** Jump to the top/bottom of this story's own project (ALF-110, `moveStoryInProject`). */
  moveInProject: (ref: string, toTop: boolean) => void;
  /** Jump to the top/bottom of the whole Backlog (`moveStory`). */
  move: (ref: string, toTop: boolean) => void;
}

/**
 * One Backlog row, single column: a link body to the story's detail modal in its project board
 * (`/code/<projectId>?story=<ref>` — see board.tsx's deep-link seam) showing the ref, title,
 * a project badge, an epic badge, and a **status badge for every factory state** (the shared
 * `StateChip`, not `story-card`'s blocked/abandoned-only chip); plus three button PAIRS (ALF-110),
 * each with hover text explaining what it does — single chevrons to swap with the visible
 * neighbour, double chevrons to jump to the top/bottom of the story's own PROJECT, and
 * arrow-to-line icons to jump to the top/bottom of the WHOLE Backlog — kept OUTSIDE the link so
 * there are no nested interactive elements (mirroring how `story-card` separates its clickable
 * body from its launch buttons).
 *
 * Forwards a ref to the root `<li>` so the Backlog's `useFlipList` can animate the reorder.
 *
 * Every button reorders the list INSTANTLY — the row steps through each swap/jump live, even
 * across a rapid burst. The store saves them in click order.
 */
export const BacklogRow = React.forwardRef<HTMLLIElement, BacklogRowProperties>(function BacklogRow(
  {
    story,
    projectColor,
    prevRef,
    nextRef,
    isProjectTop,
    isProjectBottom,
    isBacklogTop,
    isBacklogBottom,
    reorder,
    moveInProject,
    move,
  },
  ref,
) {
  const storyRef = story.ref;
  const href = storyBoardHref(story.project_id ?? '', storyRef ?? '');

  // The reorder chevrons enlarge to a real ≥44px tap target on mobile (their own box, not an
  // invisible overlay — stacked up/down would otherwise collide), back to today's 20px at md+.
  const reorderButtonClass = 'h-11 w-11 md:h-5 md:w-5';
  const reorderIconClass = 'h-5 w-5 md:h-3.5 md:w-3.5';

  return (
    <li
      ref={ref}
      className="flex items-center gap-2 rounded-lg border border-border bg-surface transition-colors duration-100 hover:border-accent-teal/50 focus-within:ring-2 focus-within:ring-accent-blue focus-within:ring-offset-1 focus-within:ring-offset-background motion-reduce:transition-none"
    >
      <ViewLink
        href={href}
        aria-label={`Open ${storyRef ?? ''} ${story.title ?? ''}`}
        className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-1 rounded-l-lg px-3 py-2 focus:outline-none md:items-center"
      >
        <StoryRef color={projectColor} className="shrink-0 text-sm md:text-xs">
          {storyRef}
        </StoryRef>
        {/* On mobile the title takes the head line's full remaining width and *wraps* at
          text-base (no longer truncated to "Disabl…"); at md+ it truncates on a single line
          exactly as today. */}
        <span className="min-w-0 flex-1 break-words text-base text-foreground md:truncate md:text-sm">
          {story.title}
        </span>
        {/* Project / epic / status badges: on mobile they wrap to a full-width footer line
          below the title; at md+ `display:contents` dissolves the wrapper so they sit inline
          to the title's right again — today's single crowded line. */}
        <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 md:contents">
          <Badge variant="plain" className={projectBadgeClasses(projectColor)}>
            {story.project_name ?? story.project_key}
          </Badge>
          <Badge variant="secondary">
            <span>{story.epic_name}</span>
            <span className="ml-1 font-mono text-muted-foreground/70">{story.epic_ref}</span>
          </Badge>
          <StateChip state={story.factory_state} />
        </div>
      </ViewLink>

      <div className="flex shrink-0 items-center gap-0.5 pr-1.5 md:pr-1.5">
        <div className="flex flex-col">
          <IconButton
            size="sm"
            className={reorderButtonClass}
            aria-label={`Move ${storyRef ?? ''} up`}
            title="Swap with the story above"
            disabled={prevRef === null}
            onClick={() => {
              if (storyRef !== null && prevRef !== null) reorder(storyRef, prevRef);
            }}
          >
            <ChevronUp size={14} className={reorderIconClass} />
          </IconButton>
          <IconButton
            size="sm"
            className={reorderButtonClass}
            aria-label={`Move ${storyRef ?? ''} down`}
            title="Swap with the story below"
            disabled={nextRef === null}
            onClick={() => {
              if (storyRef !== null && nextRef !== null) reorder(storyRef, nextRef);
            }}
          >
            <ChevronDown size={14} className={reorderIconClass} />
          </IconButton>
        </div>
        <div className="flex flex-col">
          <IconButton
            size="sm"
            className={reorderButtonClass}
            aria-label={`Move ${storyRef ?? ''} to top of project`}
            title="Move to the top of this story's project"
            disabled={isProjectTop}
            onClick={() => {
              if (storyRef !== null) moveInProject(storyRef, true);
            }}
          >
            <ChevronsUp size={14} className={reorderIconClass} />
          </IconButton>
          <IconButton
            size="sm"
            className={reorderButtonClass}
            aria-label={`Move ${storyRef ?? ''} to bottom of project`}
            title="Move to the bottom of this story's project"
            disabled={isProjectBottom}
            onClick={() => {
              if (storyRef !== null) moveInProject(storyRef, false);
            }}
          >
            <ChevronsDown size={14} className={reorderIconClass} />
          </IconButton>
        </div>
        <div className="flex flex-col">
          <IconButton
            size="sm"
            className={reorderButtonClass}
            aria-label={`Move ${storyRef ?? ''} to top of list`}
            title="Move to the top of the whole Backlog"
            disabled={isBacklogTop}
            onClick={() => {
              if (storyRef !== null) move(storyRef, true);
            }}
          >
            <ArrowUpToLine size={14} className={reorderIconClass} />
          </IconButton>
          <IconButton
            size="sm"
            className={reorderButtonClass}
            aria-label={`Move ${storyRef ?? ''} to bottom of list`}
            title="Move to the bottom of the whole Backlog"
            disabled={isBacklogBottom}
            onClick={() => {
              if (storyRef !== null) move(storyRef, false);
            }}
          >
            <ArrowDownToLine size={14} className={reorderIconClass} />
          </IconButton>
        </div>
      </div>
    </li>
  );
});
