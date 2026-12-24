'use client';

import * as React from 'react';

import { BacklogRow } from '@/components/code/backlog/backlog-row';
import { projectColorFor } from '@/lib/code/project-color';
import { useFlipList } from '@/lib/hooks/use-flip-list';
import { useCodeActions, useProjects, useRankFlags } from '@/lib/stores/code-store';
import type { CodeStory } from '@/lib/types';

interface BacklogListProperties {
  /** The stories to render, already filtered and in the order they should appear. */
  stories: CodeStory[];
  /** Shown in place of the list when `stories` is empty. */
  emptyMessage: React.ReactNode;
}

/**
 * The shared, reorderable story list behind both the Backlog and the Needs-human-action view: one
 * `BacklogRow` per story in the given order, wired to the CodeProvider reorder/move actions and
 * FLIP-animated (honouring `prefers-reduced-motion`). The single chevrons swap a story with its
 * visible neighbour; the double chevrons jump it to the top/bottom of ITS OWN PROJECT; the
 * arrow-to-line icons jump it to the top/bottom of the WHOLE Backlog. Only the single chevrons
 * depend on which rows are shown: the jumps (and when they're disabled) ignore the caller's
 * filtering.
 *
 * The caller owns which `stories` to pass and the `emptyMessage`. Must be mounted under a
 * `CodeProvider` (reads `useProjects` / `useCodeActions`).
 */
export function BacklogList({ stories, emptyMessage }: BacklogListProperties) {
  const projects = useProjects();
  const { reorderStory, moveStoryInProject, moveStory } = useCodeActions();

  const rankFlagsOf = useRankFlags();

  // Animate the reorder: FLIP keyed by item_id over the currently rendered order.
  const registerRow = useFlipList(stories.map((story) => story.item_id ?? ''));

  if (stories.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border p-10">
        <p className="max-w-sm text-center text-sm text-muted-foreground">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {stories.map((story, index) => {
        const flags = rankFlagsOf(story);
        return (
          <BacklogRow
            key={story.item_id}
            ref={registerRow(story.item_id ?? '')}
            story={story}
            projectColor={projectColorFor(projects, story.project_id)}
            prevRef={index === 0 ? null : (stories[index - 1]?.ref ?? null)}
            nextRef={index === stories.length - 1 ? null : (stories[index + 1]?.ref ?? null)}
            isProjectTop={flags.isProjectTop}
            isProjectBottom={flags.isProjectBottom}
            isBacklogTop={flags.isBacklogTop}
            isBacklogBottom={flags.isBacklogBottom}
            reorder={reorderStory}
            moveInProject={moveStoryInProject}
            move={moveStory}
          />
        );
      })}
    </ul>
  );
}
