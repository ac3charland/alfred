'use client';

import {
  ArrowDownToLine,
  ArrowUpDown,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
} from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/atoms/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/atoms/dropdown-menu';
import { IconButton } from '@/components/atoms/icon-button';
import { StoryRef } from '@/components/atoms/story-ref';
import { StateChip } from '@/components/code/state-chip';
import { ViewLink } from '@/components/tasks/view-link';
import { storyBoardHref } from '@/lib/code/board-links';
import { type ProjectColor, projectBadgeClasses } from '@/lib/code/project-color';
import { TOUCH_QUERY, useMediaQuery } from '@/lib/hooks/use-media-query';
import type { CodeStory } from '@/lib/types';
import { cn } from '@/lib/utils';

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
  /** Swap with a visible neighbour (the store's `reorderStory`). */
  reorder: (ref: string, neighbourRef: string) => void;
  /** Jump to the top/bottom of the story's own project, ALF-110 (the store's `moveStoryInProject`). */
  moveInProject: (ref: string, toTop: boolean) => void;
  /** Jump to the top/bottom of the whole Backlog (the store's `moveStory`). */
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
 * body from its launch buttons). On touch the six collapse into one "Reorder" menu: six 44px
 * targets would starve the title, and a stray tap under a scrolling thumb silently re-ranks.
 *
 * Forwards a ref to the root `<li>` so the Backlog's `useFlipList` can animate the reorder.
 *
 * Every button reorders the list INSTANTLY — the row steps through each swap/jump live, even
 * across a rapid burst. The store owns the network sync: one click-ordered queue for every
 * story's priority writes (see `CodeProvider`), so the row just says what was clicked.
 */
export const BacklogRow = React.forwardRef<HTMLLIElement, BacklogRowProperties>(function BacklogRow(
  {
    story,
    projectColor,
    prevRef,
    nextRef,
    isProjectTop,
    isProjectBottom,
    reorder,
    moveInProject,
    move,
  },
  ref,
) {
  const storyRef = story.ref;
  const href = storyBoardHref(story.project_id ?? '', storyRef ?? '');

  const isTouch = useMediaQuery(TOUCH_QUERY);
  const name = storyRef ?? '';

  // One list behind both renderings, in the desktop cluster's column pairs, so the menu and the
  // buttons cannot drift apart on handlers or disabled rules.
  const actions = [
    [
      {
        label: 'Move up',
        ariaLabel: `Move ${name} up`,
        title: 'Swap with the story above',
        Icon: ChevronUp,
        disabled: prevRef === null,
        run: () => {
          if (storyRef !== null && prevRef !== null) reorder(storyRef, prevRef);
        },
      },
      {
        label: 'Move down',
        ariaLabel: `Move ${name} down`,
        title: 'Swap with the story below',
        Icon: ChevronDown,
        disabled: nextRef === null,
        run: () => {
          if (storyRef !== null && nextRef !== null) reorder(storyRef, nextRef);
        },
      },
    ],
    [
      {
        label: 'To top of project',
        ariaLabel: `Move ${name} to top of project`,
        title: "Move to the top of this story's project",
        Icon: ChevronsUp,
        disabled: isProjectTop,
        run: () => {
          if (storyRef !== null) moveInProject(storyRef, true);
        },
      },
      {
        label: 'To bottom of project',
        ariaLabel: `Move ${name} to bottom of project`,
        title: "Move to the bottom of this story's project",
        Icon: ChevronsDown,
        disabled: isProjectBottom,
        run: () => {
          if (storyRef !== null) moveInProject(storyRef, false);
        },
      },
    ],
    [
      {
        label: 'To top of list',
        ariaLabel: `Move ${name} to top of list`,
        title: 'Move to the top of the whole Backlog',
        Icon: ArrowUpToLine,
        disabled: prevRef === null,
        run: () => {
          if (storyRef !== null && prevRef !== null) move(storyRef, true);
        },
      },
      {
        label: 'To bottom of list',
        ariaLabel: `Move ${name} to bottom of list`,
        title: 'Move to the bottom of the whole Backlog',
        Icon: ArrowDownToLine,
        disabled: nextRef === null,
        run: () => {
          if (storyRef !== null && nextRef !== null) move(storyRef, false);
        },
      },
    ],
  ];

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
        <span className="min-w-0 flex-1 break-words text-base text-foreground touch:min-w-40 touch:[overflow-wrap:anywhere] md:truncate md:text-sm">
          {story.title}
        </span>
        {/* Project / epic / status badges: on mobile they wrap to a full-width footer line
          below the title; at md+ `display:contents` dissolves the wrapper so they sit inline
          to the title's right again — today's single crowded line. */}
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-3 gap-y-1 md:contents">
          <Badge
            variant="plain"
            className={cn(
              projectBadgeClasses(projectColor),
              'touch:min-w-0 touch:max-w-full touch:shrink touch:truncate',
            )}
          >
            {story.project_name ?? story.project_key}
          </Badge>
          <Badge
            variant="secondary"
            className="touch:flex touch:min-w-0 touch:max-w-full touch:shrink"
          >
            <span className="touch:min-w-0 touch:truncate">{story.epic_name}</span>
            <span className="ml-1 font-mono text-muted-foreground/70 touch:shrink-0">
              {story.epic_ref}
            </span>
          </Badge>
          <StateChip state={story.factory_state} />
        </div>
      </ViewLink>

      {isTouch ? (
        <div className="shrink-0 pr-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton size="lg" className="size-11" aria-label={`Reorder ${name}`}>
                <ArrowUpDown size={18} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {actions.flat().map(({ label, title, Icon, disabled, run }) => (
                <DropdownMenuItem key={label} title={title} disabled={disabled} onSelect={run}>
                  <Icon size={14} />
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : (
        // `touch:hidden` covers the server render, which cannot know the device.
        <div className="flex shrink-0 items-center gap-0.5 pr-1.5 touch:hidden">
          {actions.map((pair) => (
            <div key={pair[0]?.label} className="flex flex-col">
              {pair.map(({ label, ariaLabel, title, Icon, disabled, run }) => (
                <IconButton
                  key={label}
                  size="sm"
                  aria-label={ariaLabel}
                  title={title}
                  disabled={disabled}
                  onClick={run}
                >
                  <Icon size={14} />
                </IconButton>
              ))}
            </div>
          ))}
        </div>
      )}
    </li>
  );
});
