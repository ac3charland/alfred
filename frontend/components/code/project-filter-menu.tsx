'use client';

import { GitBranch } from 'lucide-react';
import * as React from 'react';

import { CheckboxFilterMenu, type FilterOption } from '@/components/atoms/checkbox-filter-menu';
import { projectColorFor, projectTextClasses } from '@/lib/code/project-color';
import type { Project } from '@/lib/types';
import { cn } from '@/lib/utils';

export interface ProjectFilterMenuProperties {
  /**
   * The projects offered as checkboxes. Pass them in CREATION order (`useProjects`), not the
   * live ranking — a checklist whose rows reshuffle as work is re-ranked is unusable, and the
   * list is what each project's colour resolves against (its pick, else its creation slot).
   */
  projects: Project[];
  /** The ids of the projects picked out; empty means the Backlog lists every project (ALF-201). */
  selected: readonly string[];
  /** Toggle one project in or out of the selection. */
  onToggle: (projectId: string) => void;
  /** Whether any project is picked out — surfaces the teal highlight + a count. */
  isFiltering: boolean;
}

/**
 * The Backlog's "Filter by project" dropdown (ALF-156): one checkbox per project, each carrying
 * the project's own palette colour on a `GitBranch` glyph so the menu reads with the same tinted
 * treatment as the row badges and the sidebar. It rests with nothing checked, and checking a
 * project narrows the list to it (ALF-201). The caller owns the selection (see
 * `useProjectFilter`).
 */
export function ProjectFilterMenu({
  projects,
  selected,
  onToggle,
  isFiltering,
}: ProjectFilterMenuProperties) {
  const options = React.useMemo<readonly FilterOption<string>[]>(
    () =>
      projects.map((project) => ({
        value: project.id,
        label: (
          <span className="flex min-w-0 items-center gap-1.5">
            <GitBranch
              size={13}
              className={cn('shrink-0', projectTextClasses(projectColorFor(projects, project.id)))}
            />
            <span className="touch:truncate">{project.name}</span>
          </span>
        ),
      })),
    [projects],
  );

  return (
    <CheckboxFilterMenu
      label="Filter by project"
      options={options}
      selected={selected}
      onToggle={onToggle}
      isFiltering={isFiltering}
    />
  );
}
