'use client';

import * as React from 'react';

import { StoryRef } from '@/components/atoms/story-ref';
import { StateChip } from '@/components/code/state-chip';
import { ViewLink } from '@/components/tasks/view-link';
import { storyBoardHref } from '@/lib/code/board-links';
import type { ProjectColor } from '@/lib/code/project-color';
import type { CodeStory } from '@/lib/types';

interface QueueWidgetRowProperties {
  story: CodeStory;
  /** The story's project colour (ALF-50), resolved by the pane from the project order. */
  projectColor: ProjectColor;
}

/**
 * One compact digest row: the story's ref, its title, and its factory state, linking to the
 * story's detail modal on its project board (`/code/<projectId>?story=<ref>`).
 *
 * Deliberately narrower than a `BacklogRow`: no project key pill, because the ref already
 * OPENS with the project key and the pill would print `ALF` twice on one line. The project
 * signal moves onto the ref instead, tinted with that project's colour — which buys back the
 * ~50px a two-up pane row needs for its title.
 */
export function QueueWidgetRow({ story, projectColor }: QueueWidgetRowProperties) {
  return (
    <li>
      <ViewLink
        href={storyBoardHref(story.project_id ?? '', story.ref ?? '')}
        className="flex min-w-0 items-center gap-2 rounded px-1.5 py-1 hover:bg-secondary/60 touch:min-h-11 touch:flex-wrap touch:gap-y-1 touch:py-2"
      >
        <StoryRef color={projectColor} className="shrink-0 text-xs">
          {story.ref}
        </StoryRef>
        {/* On touch the title leads on lines of its own, above the ref and state. */}
        <span className="min-w-0 flex-1 truncate text-sm text-foreground touch:order-first touch:line-clamp-2 touch:basis-full touch:whitespace-normal touch:[overflow-wrap:anywhere]">
          {story.title}
        </span>
        <StateChip state={story.factory_state} />
      </ViewLink>
    </li>
  );
}
