'use client';

import { useDroppable } from '@dnd-kit/core';
import * as React from 'react';
import { flushSync } from 'react-dom';

import { Button } from '@/components/atoms/button';
import { Skeleton } from '@/components/atoms/skeleton';
import { useBoardDrag } from '@/components/code/board/board-dnd-provider';
import { DraggableStoryCard } from '@/components/code/board/draggable-story-card';
import type { LaunchPhase } from '@/lib/code/launch';
import type { ProjectColor } from '@/lib/code/project-color';
import { laneDropId, resolveLaneDrop } from '@/lib/dnd/move-story-lane';
import type { BoardLane } from '@/lib/stores/code-store';
import type { LoadState } from '@/lib/stores/use-code-loads';
import type { CodeStory } from '@/lib/types';
import { cn } from '@/lib/utils';

import {
  laneBaseClass,
  laneCapToggleClass,
  laneCappedCardClass,
  laneDropActiveClass,
} from './swimlane.styles';

/**
 * The Done lane opens collapsed to its latest few completions and reveals more on demand (ALF-81):
 * it accumulates every finished story, so showing them all would bury the active lanes. Both are
 * lane-local, so a later state's swimlanes are unaffected.
 */
const DONE_INITIAL_VISIBLE = 3;
const DONE_REVEAL_STEP = 5;

/**
 * How many cards an unfinished lane shows on a touch screen before it is expanded (ALF-391). A
 * phone shows about one lane at a time, so a long one pushes every epic below it off screen.
 */
const TOUCH_LANE_CAP = 3;

export interface SwimlaneProperties {
  /** The lane to render: one happy-path state, its label, and the stories in it. */
  lane: BoardLane;
  /** The epic whose row this lane sits in — half of the lane's drop id (see `laneDropId`). */
  epicId: string;
  /** Forwarded to each card, which tints its ref with it. */
  projectColor: ProjectColor;
  /** Forwarded to each card's `onOpen` (the detail-modal seam). */
  onOpenStory?: (story: CodeStory) => void;
  /** Forwarded to each card's `onOpenSession` (the human-launch action). */
  onOpenSession?: (story: CodeStory, phase: LaunchPhase) => void | Promise<void>;
  /** Where the project's finished stories stand; only the Done lane reads it. */
  history?: LoadState;
}

/**
 * One vertical swimlane within an epic's board row: a fixed-width column headed by
 * the factory-state label + a live count, with the state's stories stacked as cards. The fixed
 * width keeps the row of lanes horizontally scrollable in the dense layout.
 *
 * Each lane is also a **drop target**: dragging a card here moves that story to this state
 * (ALF-155), through the same optimistic write the detail modal's status menu makes. It lights
 * up only for a drag it would actually accept — a card from its own epic that isn't already in
 * this state — so the highlight never promises a move the drop refuses.
 *
 * On a touch screen every lane but Done opens capped to its highest-priority cards, plus any
 * blocked one (ALF-391). The cap is CSS rather than a media-query hook so the server-rendered
 * board arrives already capped instead of collapsing at hydration.
 *
 * An empty lane shows a faint placeholder so the column reads as "nothing here yet" rather
 * than looking broken.
 */
export function Swimlane({
  lane,
  epicId,
  projectColor,
  onOpenStory,
  onOpenSession,
  history = 'loaded',
}: SwimlaneProperties) {
  const dropId = laneDropId(epicId, lane.state);
  const { setNodeRef, isOver } = useDroppable({ id: dropId });
  const { activeStory } = useBoardDrag();
  // The same resolver the drop runs, so highlight and outcome can never disagree.
  const accepts = activeStory !== null && resolveLaneDrop(activeStory, dropId) !== null;
  const isDropTarget = isOver && accepts;

  // The Done lane is capped to its latest few completions until "Show more" reveals another
  // batch; every other lane renders every card (CSS caps it on touch, below), leaving the
  // counter at its initial value, unread.
  const [visibleCount, setVisibleCount] = React.useState(DONE_INITIAL_VISIBLE);
  const collapsible = lane.state === 'done';
  // Until the finished stories land, the Done lane holds only what the tab already had (a card just
  // dragged there, say): all of it shows, with no count to promise and nothing more to reveal.
  const pending = collapsible ? history : 'loaded';
  const shownStories =
    collapsible && pending === 'loaded' ? lane.stories.slice(0, visibleCount) : lane.stories;
  const hiddenCount = lane.stories.length - shownStories.length;
  const revealNext = Math.min(DONE_REVEAL_STEP, hiddenCount);

  const [expanded, setExpanded] = React.useState(false);
  // `rank` is the card's place in the lane, which the store orders by priority. A blocked card is
  // never capped: the epic's "N blocked" badge must not point at a card that isn't on screen.
  const isOverCap = (story: CodeStory, rank: number) =>
    !collapsible && rank >= TOUCH_LANE_CAP && story.factory_state !== 'blocked';
  const overCapCount = lane.stories.filter((story, rank) => isOverCap(story, rank)).length;
  const capToggle = React.useRef<HTMLButtonElement>(null);
  const toggleCap = () => {
    // Commit first, so the scroll measures the folded lane.
    flushSync(() => {
      setExpanded(!expanded);
    });
    // Folding removes cards above the control, which can leave the whole lane off screen (iOS
    // Safari has no scroll anchoring). jsdom lacks `scrollIntoView`, so feature-detect it.
    const node = capToggle.current;
    if (expanded && typeof node?.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'center' });
    }
  };

  return (
    <section
      ref={setNodeRef}
      aria-label={lane.label}
      data-drop-over={isDropTarget ? 'true' : undefined}
      className={cn(laneBaseClass, isDropTarget && laneDropActiveClass)}
    >
      <header className="flex items-center justify-between gap-2 px-3 py-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {lane.label}
        </h4>
        {pending === 'loading' ? <Skeleton className="h-5 w-6 shrink-0 rounded-full" /> : null}
        {pending === 'loaded' ? (
          <span className="shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
            {lane.stories.length}
          </span>
        ) : null}
      </header>
      <div className="flex flex-col gap-2 px-2 pb-2">
        {lane.stories.length === 0 && pending !== 'loading' ? (
          <p className="px-1 py-2 text-xs text-muted-foreground/50">
            {pending === 'failed' ? 'Not loaded' : 'No stories'}
          </p>
        ) : (
          shownStories.map((story, rank) => {
            const openProperty = onOpenStory ? { onOpen: onOpenStory } : {};
            const sessionProperty = onOpenSession ? { onOpenSession } : {};
            return (
              <DraggableStoryCard
                key={story.item_id}
                story={story}
                projectColor={projectColor}
                className={!expanded && isOverCap(story, rank) ? laneCappedCardClass : undefined}
                {...openProperty}
                {...sessionProperty}
              />
            );
          })
        )}
        {pending === 'loading' ? (
          <>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </>
        ) : null}
        {hiddenCount > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            className="justify-center text-xs font-medium text-muted-foreground"
            onClick={() => {
              setVisibleCount((current) => current + DONE_REVEAL_STEP);
            }}
          >
            Show {revealNext} more
          </Button>
        ) : null}
        {overCapCount > 0 ? (
          <Button
            ref={capToggle}
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            className={laneCapToggleClass}
            onClick={toggleCap}
          >
            {expanded ? 'Show less' : `Show ${String(overCapCount)} more`}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
