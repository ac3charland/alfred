'use client';

import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  FileText,
  MoreHorizontal,
  Pencil,
  Plus,
  Rocket,
  Sparkles,
} from 'lucide-react';
import * as React from 'react';

import { Badge } from '@/components/atoms/badge';
import { Button } from '@/components/atoms/button';
import { DisclosureToggle } from '@/components/atoms/disclosure-toggle';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/atoms/dropdown-menu';
import { InlineEditField } from '@/components/atoms/inline-edit-field';
import { InlineNoteField } from '@/components/atoms/inline-note-field';
import { EpicSpecModal } from '@/components/code/epic-spec-modal';
import { NewStoryDialog } from '@/components/code/new-story-dialog';
import { StoryCard } from '@/components/code/story-card';
import { Swimlane } from '@/components/code/swimlane';
import type { EpicLaunchPhase, LaunchPhase } from '@/lib/code/launch';
import type { ProjectColor } from '@/lib/code/project-color';
import { useInlineEdit } from '@/lib/hooks/use-inline-edit';
import type { BoardEpic } from '@/lib/stores/code-store';
import { useCodeActions } from '@/lib/stores/code-store';
import type { LoadState } from '@/lib/stores/use-code-loads';
import type { CodeFactoryState, CodeStory, Epic } from '@/lib/types';

/** The phase-appropriate launch handler the board threads to every card. */
export type OpenSessionHandler = (story: CodeStory, phase: LaunchPhase) => void | Promise<void>;

/**
 * The epic header's notes-editing area. Notes go through the store's optimistic
 * `updateEpic`. Sits OUTSIDE the collapse toggle button (no nested interactive elements).
 *
 * The display/edit swap itself is the shared `InlineNoteField` — the same affordance the folder
 * view and the board header use for their descriptions.
 */
function EpicHeaderActions({ epic }: { epic: Epic }) {
  const { updateEpic } = useCodeActions();

  return (
    <div className="flex flex-col gap-2 border-b border-border/40 px-4 pb-3">
      <InlineNoteField
        value={epic.notes}
        emptyLabel="Add epic notes…"
        placeholder="Epic notes…"
        editLabel="Edit epic notes"
        onSave={(notes) => updateEpic(epic.id, { notes })}
      />
    </div>
  );
}

interface EpicBlockProperties {
  board: BoardEpic;
  /** The board's project colour, handed to every card so its ref wears it. */
  projectColor: ProjectColor;
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** The happy-path states whose swimlanes are shown (the board's "Filter by status"). */
  visibleStates: readonly CodeFactoryState[];
  showAbandoned: boolean;
  onOpenStory: (story: CodeStory) => void;
  onOpenSession: OpenSessionHandler;
  /** Where the project's finished stories stand, for each Done lane. */
  history?: LoadState;
}

/** One epic block: a collapsible header + (when open) its row of swimlanes. */
export function EpicBlock({
  board,
  projectColor,
  collapsed,
  onToggleCollapse,
  visibleStates,
  showAbandoned,
  onOpenStory,
  onOpenSession,
  history = 'loaded',
}: EpicBlockProperties) {
  const { epic, lanes, abandonedStories, blockedCount } = board;
  // Only render the lanes whose state passes the board-level status filter.
  const visibleLanes = lanes.filter((lane) => visibleStates.includes(lane.state));
  const { updateEpic, createStory, openEpicSession } = useCodeActions();
  const headingId = `epic-${epic.id}-heading`;
  const regionId = `epic-${epic.id}-lanes`;
  const archived = epic.archived_at !== null;
  const [pending, setPending] = React.useState(false);
  // Ephemeral session UI (like the board's collapse Set): whether this epic's "new story"
  // modal is open, and whether its spec modal is.
  const [newStoryOpen, setNewStoryOpen] = React.useState(false);
  const [specOpen, setSpecOpen] = React.useState(false);
  // "View spec" only exists once a refinement PR has recorded one.
  const hasSpec = epic.spec_path !== null;

  // The epic launches: build the phase's prompt, copy it, open the tab. Unlike the story launch
  // there is no state write to await first — an epic has no lifecycle, for either phase. A
  // rejection means the epic or its project vanished from the store; swallow it so no unhandled
  // rejection surfaces.
  const launchEpic = async (phase: EpicLaunchPhase) => {
    try {
      await openEpicSession(epic.id, phase);
    } catch {
      // Nothing was written, so there is nothing to undo.
    }
  };

  const toggleArchive = async () => {
    setPending(true);
    try {
      await updateEpic(epic.id, { archived_at: archived ? null : new Date().toISOString() });
    } catch {
      // The store rolled the change back.
    } finally {
      setPending(false);
    }
  };

  // Inline title editing: when active, the header toggle becomes a row with the shared inline
  // editor. The save state machine (trim → exit → no-op empty/unchanged → rollback on throw)
  // lives in useInlineEdit; focus, Enter/Escape, and outside-click dismiss live in the shared
  // InlineEditField atom (its pointerdown dismiss survives Radix restoring focus to the trigger
  // when this editor is opened from the dropdown menu).
  const saveTitle = React.useCallback(
    (next: string) => updateEpic(epic.id, { name: next }),
    [epic.id, updateEpic],
  );
  const titleEdit = useInlineEdit(epic.name, saveTitle);
  const editingTitle = titleEdit.isEditing;

  return (
    <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface/50">
      <h3 id={headingId} className="m-0 flex items-stretch touch:flex-wrap">
        {editingTitle ? (
          /* When editing title: the disclosure chrome stays, with the shared inline editor in
             place of the name. */
          <div className="flex flex-1 items-center gap-2 px-4 py-3 touch:min-w-0">
            {collapsed ? (
              <ChevronRight size={16} className="shrink-0 text-muted-foreground" />
            ) : (
              <ChevronDown size={16} className="shrink-0 text-muted-foreground" />
            )}
            {epic.archived_at === null ? null : (
              <Archive size={14} className="shrink-0 text-muted-foreground" />
            )}
            <InlineEditField
              value={titleEdit.draft}
              onChange={titleEdit.setDraft}
              onSubmit={() => {
                void titleEdit.save();
              }}
              onCancel={titleEdit.cancel}
              confirmLabel="Confirm title"
              inputLabel="Edit epic title"
              requireValue={false}
              selectAllOnFocus
              className="flex-1"
              inputClassName="py-0.5 font-medium focus-visible:ring-offset-0"
              confirmClassName="focus-visible:ring-offset-0"
            />
            <span className="shrink-0 font-mono text-xs text-muted-foreground">{epic.ref}</span>
          </div>
        ) : (
          /* Normal state: the collapse toggle button. */
          <DisclosureToggle
            variant="header"
            aria-expanded={!collapsed}
            aria-controls={regionId}
            onClick={onToggleCollapse}
            className="touch:min-w-0"
          >
            {collapsed ? (
              <ChevronRight size={16} className="shrink-0 text-muted-foreground" />
            ) : (
              <ChevronDown size={16} className="shrink-0 text-muted-foreground" />
            )}
            {epic.archived_at === null ? null : (
              <Archive size={14} className="shrink-0 text-muted-foreground" />
            )}
            {/* Dissolved on desktop; on touch a box of its own, so the ref wraps whole below a
                long name instead of squeezing it. */}
            <span className="contents touch:flex touch:min-w-0 touch:flex-1 touch:flex-wrap touch:items-baseline touch:gap-x-2">
              <span className="font-medium text-foreground touch:min-w-0 touch:[overflow-wrap:anywhere]">
                {epic.name}
              </span>
              <span className="font-mono text-xs text-muted-foreground touch:shrink-0 touch:whitespace-nowrap">
                {epic.ref}
              </span>
            </span>
          </DisclosureToggle>
        )}

        {/* How many of this epic's stories are blocked (ALF-136). Blocked cards now sit in their
            own lanes rather than a labelled bucket, so this badge is the at-a-glance signal that
            an epic is holding blocked work — including while it is collapsed. It sits OUTSIDE the
            disclosure button so it survives the rename swap and stays out of the button's name. */}
        {blockedCount > 0 ? (
          // On touch the badge takes its own line under the header, leaving the name the width.
          <span className="contents touch:order-last touch:flex touch:basis-full touch:px-4 touch:pb-2">
            <Badge
              variant="alert"
              className="mr-2 shrink-0 self-center font-semibold uppercase tracking-wide"
            >
              {blockedCount} blocked
            </Badge>
          </span>
        ) : null}

        {/* The "+" (new story) trigger sits immediately to the left of the 3-dot menu; both
            hide while the title is being renamed. */}
        {editingTitle ? null : (
          <Button
            size="icon"
            variant="ghost"
            aria-label={`New story in ${epic.name}`}
            className="h-7 w-7 shrink-0 self-center text-muted-foreground touch:size-11"
            onClick={() => {
              setNewStoryOpen(true);
            }}
          >
            <Plus size={15} />
          </Button>
        )}

        {/* 3-dot actions menu in the title corner: Edit title, the epic-refinement launch, then
            (once a spec exists) the epic one-shot launch and View spec, with Archive/Unarchive
            below the separator. Both spec-gated items need something written down: one implements
            the epic spec, the other renders it. */}
        {editingTitle ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Epic actions"
                className="mr-2 h-7 w-7 shrink-0 self-center text-muted-foreground touch:size-11"
              >
                <MoreHorizontal size={15} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={titleEdit.begin}>
                <Pencil size={13} />
                Edit title
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  void launchEpic('epic-refinement');
                }}
              >
                <Sparkles size={13} />
                Refine epic in Claude Code
              </DropdownMenuItem>
              {hasSpec ? (
                <DropdownMenuItem
                  onSelect={() => {
                    void launchEpic('epic-implementation');
                  }}
                >
                  <Rocket size={13} />
                  Implement epic in Claude Code
                </DropdownMenuItem>
              ) : null}
              {hasSpec ? (
                <DropdownMenuItem
                  onSelect={() => {
                    setSpecOpen(true);
                  }}
                >
                  <FileText size={13} />
                  View spec
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={pending}
                onSelect={() => {
                  void toggleArchive();
                }}
              >
                {archived ? (
                  <>
                    <ArchiveRestore size={13} />
                    Unarchive
                  </>
                ) : (
                  <>
                    <Archive size={13} />
                    Archive
                  </>
                )}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </h3>

      {/* Notes-editing area. Shown when the epic is expanded. */}
      {collapsed ? null : <EpicHeaderActions epic={epic} />}

      {collapsed ? null : (
        <div id={regionId} className="px-2 py-3">
          {/* The happy-path lanes that pass the status filter, horizontally scrollable to fit the
              dense layout. */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {visibleLanes.map((lane) => (
              <Swimlane
                key={lane.state}
                lane={lane}
                epicId={epic.id}
                projectColor={projectColor}
                onOpenStory={onOpenStory}
                onOpenSession={onOpenSession}
                history={history}
              />
            ))}
          </div>

          {/* Abandoned stories: the one state with no lane to return to, so it keeps a bucket of
              its own behind the board's Show-abandoned toggle. Blocked stories no longer land
              here — they stay in the lane they were blocked from. */}
          {showAbandoned && abandonedStories.length > 0 ? (
            <div className="mt-3 border-t border-border/60 pt-3">
              <h4 className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Abandoned
              </h4>
              <div className="grid grid-cols-1 gap-2 px-2 sm:grid-cols-2 lg:grid-cols-3">
                {abandonedStories.map((story) => (
                  <StoryCard
                    key={story.item_id}
                    story={story}
                    projectColor={projectColor}
                    onOpen={onOpenStory}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* The new-story modal, scoped to this epic. Its optimistic insert drops the card into
          the Needs Refinement lane immediately — or Ready for Dev when the author unchecks
          "Needs refinement" — then reconciles with the allocated ref. */}
      <NewStoryDialog
        open={newStoryOpen}
        onOpenChange={setNewStoryOpen}
        epicName={epic.name}
        epicRef={epic.ref}
        onCreateStory={(title, notes, requiresRefinement) =>
          createStory(epic.id, title, notes, requiresRefinement)
        }
      />

      {/* The read-only epic spec modal, scoped to this epic. */}
      <EpicSpecModal epic={epic} open={specOpen} onOpenChange={setSpecOpen} />
    </section>
  );
}
