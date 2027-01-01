'use client';

import { useSearchParams } from 'next/navigation';
import * as React from 'react';

import { InlineNoteField } from '@/components/atoms/inline-note-field';
import { LoadError } from '@/components/atoms/load-error';
import { BoardDndProvider } from '@/components/code/board/board-dnd-provider';
import { BoardToolbar } from '@/components/code/board/board-toolbar';
import { EpicBlock, type OpenSessionHandler } from '@/components/code/board/epic-block';
import { NewEpicDialog } from '@/components/code/new-epic-dialog';
import { StoryDetailModal } from '@/components/code/story-detail-modal';
import { CLOUD_ENVIRONMENT_MAX, ENTITY_DESCRIPTION_MAX } from '@/lib/api/schemas';
import {
  isProjectColor,
  projectColorFor,
  projectSlotColorFor,
  projectTitleClasses,
} from '@/lib/code/project-color';
import { useStatusFilter } from '@/lib/hooks/use-status-filter';
import {
  HAPPY_PATH_STATES,
  useCodeActions,
  useFinishedStories,
  useProjectBoard,
  useProjects,
} from '@/lib/stores/code-store';
import type { CodeStory } from '@/lib/types';
import { cn } from '@/lib/utils';

export interface BoardProperties {
  /** The project whose board to render (the `/code/[projectId]` route segment). */
  projectId: string;
}

/**
 * The Code board pane for one project: the project's epics **stacked vertically,
 * each collapsible**; an expanded epic shows a **horizontal row of swimlanes** for the six
 * happy-path states, with **stories as cards** (ref + title) in their state's lane.
 *
 * - **Per-epic collapse** is tracked board-locally (a Set of collapsed epic ids) so
 *   collapsing one epic leaves the others open — ephemeral session UI, like the tasks
 *   ExpansionProvider (not DB-backed).
 * - **Archived epics** are hidden behind a *Show archived* toggle (a client read filter).
 * - **blocked** stories are always visible, in the lane they were blocked from, carrying their
 *   distinct card treatment; each epic header badges how many it holds (ALF-136).
 * - **abandoned** stories have no lane to return to, so they stay in a per-epic bucket behind a
 *   *Show abandoned* toggle.
 * - **The title glows in the project's colour** (ALF-188) — its stored pick, else its creation-slot
 *   colour, resolved against the creation-ordered `useProjects` list like every other coloured
 *   project surface — and every story card's ref (and its drag ghost's) wears it too. The
 *   toolbar's palette button changes it.
 * - **The header controls** live in `BoardToolbar`, which owns their responsive shape (the
 *   view filters fold into a ⋯ menu below `md`); the board keeps the state they act on.
 *
 * Clicking a card opens the detail modal (`onOpenStory`); **dragging** one onto another of its
 * epic's lanes moves the story to that state (ALF-155), through the same optimistic write the
 * modal's status menu makes — see `BoardDndProvider`.
 */
export function Board({ projectId }: BoardProperties) {
  const { project, activeEpics, archivedEpics } = useProjectBoard(projectId);
  // This project's done and abandoned stories, read on the first visit (none for an unknown id).
  const history = useFinishedStories(project === undefined ? [] : [projectId]);
  const {
    openClaudeSession,
    createEpic,
    updateProjectDescription,
    updateProjectColor,
    updateProjectCloudEnvironment,
  } = useCodeActions();
  // Creation-ordered, not `project` alone: the slot colour is the project's position in it.
  const projects = useProjects();
  // A `?story=<ref>` deep-link (e.g. from a Backlog row) opens that story's modal — see below.
  const storyParam = useSearchParams().get('story');

  const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(() => new Set());
  const [showArchived, setShowArchived] = React.useState(false);
  const [showAbandoned, setShowAbandoned] = React.useState(false);
  // "Filter by status": hides unchecked happy-path lanes across every epic. Defaults to all six
  // shown, so an untouched board is identical to before. A blocked card follows the lane it was
  // blocked from, so it hides with that lane; abandoned cards are not lanes at all and stay
  // governed by the separate Show-abandoned toggle.
  // Keyed by project id so each board keeps its own lane selection across SPA navigation
  // to the Backlog (or another board) and back.
  const {
    statuses: visibleStates,
    toggle: toggleState,
    isFiltering,
  } = useStatusFilter(projectId, HAPPY_PATH_STATES);
  const [newEpicOpen, setNewEpicOpen] = React.useState(false);
  // The open story for the detail modal, tracked by item_id so the modal always
  // re-reads the latest row from the store (e.g. after a manual transition reshuffles it).
  const [openStoryId, setOpenStoryId] = React.useState<string | null>(null);
  // The last `?story=` param we acted on, so the resolve-during-render below fires once per
  // param change instead of every render (the react-blessed alternative to a setState effect).
  const [seenStoryParam, setSeenStoryParam] = React.useState<string | null>(null);
  // A `?story=` ref the board doesn't hold, waiting to see whether it is a finished story.
  const [pendingStory, setPendingStory] = React.useState<{
    projectId: string;
    ref: string;
  } | null>(null);

  const toggleCollapse = React.useCallback((epicId: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(epicId)) next.add(epicId);
      return next;
    });
  }, []);

  const collapseAll = React.useCallback((epicIds: readonly string[]) => {
    setCollapsed((current) => {
      const next = new Set(current);
      for (const id of epicIds) next.add(id);
      return next;
    });
  }, []);

  const openAll = React.useCallback(() => {
    setCollapsed(new Set());
  }, []);

  // Open the detail modal for the clicked card. Tracks the item_id, not the row, so
  // the modal reflects live store updates rather than a stale snapshot.
  const handleOpenStory = React.useCallback((story: CodeStory) => {
    setOpenStoryId(story.item_id);
    // A link still waiting on the history mustn't open over what the owner chose since.
    setPendingStory(null);
  }, []);

  // The human launch: await the state write then open the prefilled tab (the store
  // action owns the await-then-open; the card owns the in-flight spinner). A failed write
  // rejects — swallow it here so an unhandled rejection doesn't surface; the card re-enables.
  const handleOpenSession = React.useCallback<OpenSessionHandler>(
    async (story, phase) => {
      // A story showing a launch button always has a real ref (the view's inner-join
      // guarantee; the row type is nullable only because it's a view) — guard for the type.
      if (story.ref === null) return;
      await openClaudeSession(story.ref, phase);
    },
    [openClaudeSession],
  );

  // Resolve the open story from the current board so the modal reflects live store state
  // (every epic's lanes + abandoned bucket cover all of this project's stories).
  const allStories = [...activeEpics, ...archivedEpics].flatMap((board) => [
    ...board.lanes.flatMap((lane) => lane.stories),
    ...board.abandonedStories,
  ]);

  // Deep-link seam (ALF-35): a `?story=<ref>` opens that story's modal. Resolve the ref against
  // this board and open it. A ref the board doesn't hold may be a finished story, so it waits for
  // that read to land before it is ignored. Adjusting state DURING render (keyed on the param)
  // fires this once per param change, not every render.
  const matchRef = (ref: string) => allStories.find((s) => s.ref === ref)?.item_id ?? null;
  if (storyParam !== seenStoryParam) {
    setSeenStoryParam(storyParam);
    const match = storyParam === null ? null : matchRef(storyParam);
    if (match !== null) setOpenStoryId(match);
    setPendingStory(storyParam === null || match !== null ? null : { projectId, ref: storyParam });
  } else if (pendingStory !== null) {
    const match = pendingStory.projectId === projectId ? matchRef(pendingStory.ref) : null;
    if (match !== null) setOpenStoryId(match);
    // Dropped once it opens, once the history is in, or on leaving for another board. A failed
    // read keeps it: the retry may still bring the story.
    if (match !== null || history.status === 'loaded' || pendingStory.projectId !== projectId) {
      setPendingStory(null);
    }
  }

  if (project === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <p className="text-sm text-muted-foreground">This project could not be found.</p>
      </div>
    );
  }

  const visibleEpics = showArchived ? [...activeEpics, ...archivedEpics] : activeEpics;
  const hasAnyEpic = activeEpics.length > 0 || archivedEpics.length > 0;
  const allCollapsed =
    visibleEpics.length > 0 && visibleEpics.every((b) => collapsed.has(b.epic.id));

  const openStory = openStoryId === null ? null : allStories.find((s) => s.item_id === openStoryId);

  const pickedColor = isProjectColor(project.color) ? project.color : null;
  const resolvedColor = projectColorFor(projects, projectId);

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <h2 className={cn('font-serif text-2xl', projectTitleClasses(resolvedColor))}>
              {project.name}
            </h2>
            <span className="font-mono text-sm text-muted-foreground">{project.key}</span>
          </div>
          <BoardToolbar
            onCreateEpic={() => {
              setNewEpicOpen(true);
            }}
            hasVisibleEpics={visibleEpics.length > 0}
            allCollapsed={allCollapsed}
            onToggleCollapseAll={() => {
              if (allCollapsed) {
                openAll();
              } else {
                collapseAll(visibleEpics.map((b) => b.epic.id));
              }
            }}
            statusOptions={HAPPY_PATH_STATES}
            selectedStatuses={visibleStates}
            onToggleStatus={toggleState}
            isFiltering={isFiltering}
            showAbandoned={showAbandoned}
            onToggleAbandoned={() => {
              setShowAbandoned((on) => !on);
            }}
            hasArchivedEpics={archivedEpics.length > 0}
            showArchived={showArchived}
            onToggleArchived={() => {
              setShowArchived((on) => !on);
            }}
            projectColor={pickedColor}
            slotColor={projectSlotColorFor(projects, projectId)}
            onProjectColorChange={(color) => {
              void updateProjectColor(projectId, color).catch(() => {
                // The store already rolled the colour back and toasted.
              });
            }}
          />
        </div>

        {/* What this project is and what work belongs in it, in the owner's words (ALF-179).
            Its own row under the name/key pair, so the toolbar keeps its row and its wrapping
            behaviour. Capped in width because the board — unlike the folder column — is
            full-width, and a line of prose running its whole span reads badly. */}
        <div className="max-w-2xl">
          <InlineNoteField
            value={project.description}
            emptyLabel="Add project description…"
            placeholder="Project description…"
            editLabel="Edit project description"
            maxLength={ENTITY_DESCRIPTION_MAX}
            onSave={(description) => updateProjectDescription(projectId, description)}
          />
        </div>

        {/* The Claude Code cloud environment every launch link from this board preselects
            (ALF-279) — so each repo opens with its own network policy, setup script and secrets.
            Labelled, because a bare environment name reads as stray prose. */}
        <div className="flex max-w-2xl items-center gap-2 text-sm">
          <span className="shrink-0 text-muted-foreground/70">Cloud environment</span>
          <InlineNoteField
            value={project.cloud_environment}
            emptyLabel="Set cloud environment…"
            placeholder="Environment name or ID…"
            editLabel="Edit cloud environment"
            maxLength={CLOUD_ENVIRONMENT_MAX}
            onSave={(environment) => updateProjectCloudEnvironment(projectId, environment)}
          />
        </div>
      </div>

      {history.status === 'loading' ? (
        <span role="status" className="sr-only">
          Loading finished stories
        </span>
      ) : null}
      {hasAnyEpic && history.status === 'failed' ? (
        <LoadError message="Couldn’t load finished stories." onRetry={history.retry} />
      ) : null}

      {hasAnyEpic ? (
        // The board's own drag context: dragging a card between this epic's lanes moves the
        // story to that state (ALF-155). It nests inside the shell's task DndContext, which
        // keeps the two modules' drags from ever seeing each other.
        <BoardDndProvider projectColor={resolvedColor}>
          <div className="flex flex-col gap-3">
            {visibleEpics.map((board) => (
              <EpicBlock
                key={board.epic.id}
                board={board}
                projectColor={resolvedColor}
                collapsed={collapsed.has(board.epic.id)}
                onToggleCollapse={() => {
                  toggleCollapse(board.epic.id);
                }}
                visibleStates={visibleStates}
                showAbandoned={showAbandoned}
                onOpenStory={handleOpenStory}
                onOpenSession={handleOpenSession}
                history={history.status}
              />
            ))}
          </div>
        </BoardDndProvider>
      ) : (
        <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border p-10">
          <p className="max-w-sm text-center text-sm text-muted-foreground">
            No epics yet. Create your first epic above, or send a story to this project from the
            inbox.
          </p>
        </div>
      )}

      {/* Create a new epic directly on the board (mirrors the gate's "+ New epic"): the
          store inserts it optimistically, so the board picks it up with no refetch. */}
      <NewEpicDialog
        open={newEpicOpen}
        onOpenChange={setNewEpicOpen}
        projectName={project.name}
        onCreateEpic={(name) => createEpic(projectId, name)}
        onCreated={() => {
          // The store already inserted the epic optimistically; nothing to select here.
        }}
      />

      {/* The story detail modal: opens on a card click; reads the latest row from the
          store by item_id; reuses the board's launch handler for its primary action. */}
      <StoryDetailModal
        story={openStory ?? null}
        open={openStory !== null && openStory !== undefined}
        onOpenChange={(next) => {
          if (!next) {
            setOpenStoryId(null);
            // Clear a `?story=` deep-link so closing doesn't re-open on the next render and the
            // URL stays tidy. Replace (not push) — closing the modal shouldn't add history.
            if (storyParam !== null) {
              globalThis.history.replaceState(null, '', `/code/${projectId}`);
            }
          }
        }}
        onOpenSession={handleOpenSession}
      />
    </div>
  );
}
