'use client';

import { GitBranch } from 'lucide-react';
import * as React from 'react';

import { LoadError } from '@/components/atoms/load-error';
import { ViewHeading } from '@/components/atoms/view-heading';
import { BacklogList } from '@/components/code/backlog/backlog-list';
import { ProjectFilterMenu } from '@/components/code/project-filter-menu';
import { StatusFilterMenu } from '@/components/code/status-filter-menu';
import { isFinished } from '@/lib/code/finished';
import { useProjectFilter } from '@/lib/hooks/use-project-filter';
import { useStatusFilter } from '@/lib/hooks/use-status-filter';
import {
  ALL_FACTORY_STATES,
  DEFAULT_BACKLOG_STATUSES,
  useBacklog,
  useFinishedStories,
  useProjects,
} from '@/lib/stores/code-store';
import { ALL_PROJECTS } from '@/lib/stores/use-code-loads';

/**
 * The Backlog (`/code/backlog`). A single global, priority-ordered list of every OUTSTANDING
 * story across all projects and epics, that the owner re-ranks with chevron swaps; the project
 * boards fall in line beneath this one ranking. The bare `/code` no longer lands here — it opens
 * the Dashboard, which carries the module's "The Software Factory" hero name and the PR-ratio
 * card this view used to hold.
 *
 * - **Header:** the `GitBranch` badge and the `font-serif` title, naming the view plainly the way
 *   Needs human action does, with two multi-select dropdowns narrowing what's listed: **Filter by
 *   status** (one checkbox per factory state, defaulting to the outstanding ones so
 *   `done`/`abandoned` are hidden until checked) and **Filter by project** (ALF-156 — one checkbox
 *   per project, none checked, so the list stays cross-project until the owner picks the projects
 *   they want; ALF-201). The project control is absent on a deployment with no projects yet, where
 *   it would offer an empty menu.
 * - **List:** the shared `BacklogList` renders one `BacklogRow` per story, ranked by global
 *   `priority`, with the chevron reorder/move controls (see `BacklogList` / `BacklogRow`). Its
 *   controls act over whatever rows are currently shown, so narrowing either filter re-scopes the
 *   single-chevron swaps to the visible neighbours.
 *
 * Must be mounted under a `CodeProvider` (reads `useBacklog`; `BacklogList` reads the actions).
 */
export function Backlog() {
  // Both filters are keyed `'backlog'` so the selections persist across SPA navigation to a board
  // and back. Statuses default to the outstanding states; projects to none of them (ALF-201).
  const { statuses, toggle, isFiltering } = useStatusFilter('backlog', DEFAULT_BACKLOG_STATUSES);
  // Creation order, not the live ranking: a checklist that reshuffles as work is re-ranked is
  // unusable, and it is the list each project's colour resolves against (pick, else slot).
  const projects = useProjects();
  const {
    projectIds,
    toggle: toggleProject,
    isFiltering: isProjectFiltering,
  } = useProjectFilter('backlog');
  // The resting selection is empty, which `useBacklog` would read as the owner's "show nothing"
  // and blank the list. An empty selection is instead "no project filter": every project shows,
  // and each checked project narrows the list to it (ALF-201).
  const stories = useBacklog({
    statuses,
    ...(projectIds.length > 0 ? { projectIds } : {}),
  });
  // Finished stories are read only once a finished status is ticked: the picked projects', else all.
  const pickedScopes = projectIds.length > 0 ? projectIds : [ALL_PROJECTS];
  const history = useFinishedStories(statuses.some((s) => isFinished(s)) ? pickedScopes : []);

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewHeading
          icon={GitBranch}
          title="Backlog"
          description="Every story across your projects, ranked by priority."
          accent="code"
        />
        <div className="flex flex-wrap items-center gap-2">
          <StatusFilterMenu
            options={ALL_FACTORY_STATES}
            selected={statuses}
            onToggle={toggle}
            isFiltering={isFiltering}
          />
          {projects.length > 0 ? (
            <ProjectFilterMenu
              projects={projects}
              selected={projectIds}
              onToggle={toggleProject}
              isFiltering={isProjectFiltering}
            />
          ) : null}
        </div>
      </div>

      {history.status === 'loading' ? (
        <span role="status" className="sr-only">
          Loading finished stories
        </span>
      ) : null}
      <BacklogList
        stories={stories}
        history={history.status}
        emptyMessage="No stories yet. Send a story to the Code module from your inbox to start ranking your backlog."
      />
      {history.status === 'failed' ? (
        <LoadError message="Couldn’t load finished stories." onRetry={history.retry} />
      ) : null}
    </div>
  );
}
