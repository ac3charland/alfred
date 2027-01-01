'use client';

import type {
  RealtimePostgresChangesPayload,
  RealtimePostgresUpdatePayload,
} from '@supabase/supabase-js';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { copyToClipboard } from '@/lib/clipboard';
import { nextBlockedFrom } from '@/lib/code/blocked';
import { storyBoardHref } from '@/lib/code/board-links';
import { isFinished } from '@/lib/code/finished';
import { type EpicLaunchPhase, LAUNCH_TARGET_STATE, type LaunchPhase } from '@/lib/code/launch';
import {
  buildBugUrl,
  buildBypassUrl,
  buildDevelopmentUrl,
  buildEpicImplementationUrl,
  buildEpicRefinementUrl,
  buildRefinementUrl,
  buildSpikeUrl,
  promptFromLaunchUrl,
} from '@/lib/code/links';
import type { ProjectColor } from '@/lib/code/project-color';
import { renameStateChange, requiresRefinementFor } from '@/lib/code/refinement';
import { refinementMarkTarget } from '@/lib/code/refinement-mark';
import {
  type CodeSessionChange,
  dropSession,
  landSessionChange,
  sessionsForStory,
} from '@/lib/code/session-links';
import { codeStoryStatusPatch } from '@/lib/code/status';
import { deploymentGate } from '@/lib/deployment';
import { assertNever } from '@/lib/stores/assert-never';
import { createContextPair } from '@/lib/stores/create-context-pair';
import { runOptimisticMutation } from '@/lib/stores/optimistic-mutation';
import { useToastActions } from '@/lib/stores/toast-store';
import {
  ALL_PROJECTS,
  type FinishedScope,
  type LoadState,
  type SeededSpecs,
  type SpecEntry,
  useCodeLoads,
} from '@/lib/stores/use-code-loads';
import { createClient } from '@/lib/supabase/client';
import { deliveredColumns, joinWhenAuthenticated } from '@/lib/supabase/realtime';
import {
  isTempId,
  makeOptimisticEpic,
  makeOptimisticProject,
  makeOptimisticStory,
  tempId,
} from '@/lib/tree';
import type {
  CodeFactoryState,
  CodeItem,
  CodeItemReply,
  CodeSessionLink,
  CodeStory,
  Epic,
  FactoryCandidate,
  Project,
} from '@/lib/types';

/**
 * Code store — the source of truth for the Software Factory module (projects, epics,
 * code stories). Mirrors `folders-store` / `tasks-store`: mounted once at the shell
 * layout and seeded from server reads (`lib/data/code.ts`) with every OPEN story; components
 * read via hooks (see the data-flow skill). Finished stories, and the text of a ticket's or
 * epic's spec, are read when a screen first shows them (`use-code-loads.ts`). Mutations edit the seeded slices instantly and
 * reconcile with the server row(s), rolling back on error.
 *
 * Cross-module note (the gate): since ALF-27 the CodeProvider is seeded once at the shared
 * shell layout, so it wraps the Tasks view too — and module switching no longer re-seeds the
 * board from the server. The gate therefore routes its creates and the gated story THROUGH
 * these actions (createProject / createEpic / convertTaskToCode) so a gate-from-Tasks story
 * appears on the board without a refetch, instead of relying on the old cross-group re-seed.
 */

// ── The happy-path swimlanes, in board order. ──
// blocked/abandoned are NOT columns of their own: a blocked story keeps its card in the lane it
// was blocked FROM (see `laneStateFor`), and abandoned sits in a per-epic bucket. Both are marked
// by a card treatment rather than a column, so they're excluded from the lane list deliberately.
export const HAPPY_PATH_STATES = [
  'needs_refinement',
  'in_refinement',
  'ready_for_dev',
  'in_development',
  'in_agent_review',
  'ready_for_review',
  'done',
] as const satisfies readonly CodeFactoryState[];

export type HappyPathState = (typeof HAPPY_PATH_STATES)[number];

/** Human-readable swimlane heading per happy-path state. */
export const STATE_LABELS: Record<HappyPathState, string> = {
  needs_refinement: 'Needs Refinement',
  in_refinement: 'In Refinement',
  ready_for_dev: 'Ready for Dev',
  in_development: 'In Development',
  in_agent_review: 'Agent Review',
  ready_for_review: 'Ready for Review',
  done: 'Done',
};

/**
 * The launch phases whose session will never produce a story spec, so launching one records
 * `requires_refinement: false` alongside the state move: "Skip to Development" declares the
 * story is clear enough to build without one, and neither a spike nor a bug is refined at all.
 */
const NO_SPEC_PHASES = new Set<LaunchPhase>(['bypass', 'spike', 'bug']);

/** The off-board escape states — rendered via a card treatment, never a column of their own. */
export function isEscapeState(state: CodeFactoryState | null): boolean {
  return state === 'blocked' || state === 'abandoned';
}

/**
 * The swimlane a story's card belongs in, or `null` for one that belongs in no lane at all
 * (`abandoned`, and the view's nullable `factory_state`).
 *
 * A `blocked` story resolves to the lane it was blocked FROM (ALF-136): blocking is a flag on
 * work in flight, not a destination, so its card stays put next to the work it is holding up
 * instead of vanishing into a separate bucket. Rows blocked before `blocked_from` existed carry
 * no origin — they fall back to the FIRST lane so they stay on the board rather than disappearing.
 */
export function laneStateFor(
  story: Pick<CodeStory, 'factory_state' | 'blocked_from'>,
): HappyPathState | null {
  const state = story.factory_state === 'blocked' ? story.blocked_from : story.factory_state;
  if (state === null) return story.factory_state === 'blocked' ? HAPPY_PATH_STATES[0] : null;
  return HAPPY_PATH_STATES.find((happy) => happy === state) ?? null;
}

/**
 * Display label for ANY factory state — the happy-path lanes plus the off-board escape
 * states (Blocked / Abandoned, which have no lane). The realtime swimlane-move notification
 * needs a label for whatever state a transition lands in, so it can't use the lane-only
 * `STATE_LABELS`.
 */
export const FACTORY_STATE_LABELS: Record<CodeFactoryState, string> = {
  ...STATE_LABELS,
  blocked: 'Blocked',
  abandoned: 'Abandoned',
};

/**
 * Every factory state in display order — the happy-path lanes (board order) followed by the
 * two off-board escape states. The Backlog's "Filter by status" dropdown lists these as checkboxes.
 */
export const ALL_FACTORY_STATES = [
  ...HAPPY_PATH_STATES,
  'blocked',
  'abandoned',
] as const satisfies readonly CodeFactoryState[];

/**
 * The statuses the Backlog shows by default — every state except the completed ones
 * (`done`/`abandoned`), preserving the "outstanding-only" default the Backlog had before the
 * status filter existed.
 */
export const DEFAULT_BACKLOG_STATUSES: readonly CodeFactoryState[] = ALL_FACTORY_STATES.filter(
  (state) => isBacklogOutstanding(state),
);

/**
 * The states where a story sits awaiting the owner's eyes: a spec being reviewed (`in_refinement`)
 * and the two ready-for gates (`ready_for_dev`, `ready_for_review`). These back the "Needs human
 * action" view (ALF-103), a dedicated sidebar destination listing exactly these three states —
 * promoted from the Backlog's old one-click filter macro into its own navigable view.
 * `in_agent_review` is deliberately not one of them: its agent is still changing the code, and
 * listing it would invite merging mid-review.
 */
export const HUMAN_REVIEW_STATUSES = [
  'in_refinement',
  'ready_for_dev',
  'ready_for_review',
] as const satisfies readonly CodeFactoryState[];

/** One swimlane: a happy-path state and the stories currently in it (ref order). */
export interface BoardLane {
  state: HappyPathState;
  label: string;
  stories: CodeStory[];
}

/** One epic on the board: its row plus its swimlanes and any abandoned stories. */
export interface BoardEpic {
  epic: Epic;
  /** The happy-path swimlanes, always present and in board order (may be empty). */
  lanes: BoardLane[];
  /** Stories in `abandoned` — surfaced via the Show-abandoned toggle, not a lane. */
  abandonedStories: CodeStory[];
  /** How many of this epic's stories are `blocked` — the epic header's badge (ALF-136). */
  blockedCount: number;
}

/** The derived board for one project: active epics (with lanes) + the archived ones. */
export interface ProjectBoard {
  project: Project | undefined;
  /** Non-archived epics, ranked by their best outstanding story's priority, grouped into swimlanes. */
  activeEpics: BoardEpic[];
  /** Archived epics (hidden by default; revealed by the Show-archived toggle). */
  archivedEpics: BoardEpic[];
}

/** What the gate (or ProjectNav `+`) needs to optimistically create a project. */
export interface CreateProjectInput {
  name: string;
  github_url: string;
  key: string;
}

/** A priority click re-ranks on screen instantly; the queue syncs once clicks pause this long. */
export const PRIORITY_SYNC_DEBOUNCE_MS = 200;

/** A story a priority write re-ranks, with the rank it held before (what a failure restores). */
interface TouchedStory {
  itemId: string;
  before: number | null;
}

/** One priority click, already applied on screen, waiting its turn to reach the server. */
type PriorityWrite =
  | { kind: 'reorder'; ref: string; neighbourRef: string; touched: TouchedStory[] }
  | { kind: 'move' | 'moveInProject'; ref: string; toTop: boolean; touched: TouchedStory[] };

/** A server rank for a story, with the revision the database stamped it with (ALF-250). */
interface ServerRank {
  priority: number | null;
  /** `code_items.priority_rev`; `undefined` when a payload doesn't carry it (counts as newest). */
  rev: number | undefined;
}

/**
 * The provider's priority-write bookkeeping (ALF-250): the queue in click order, how many queued
 * or in-flight writes touch each story (`pending` is empty once the queue has settled), the newest
 * server rank heard for each story while any write was pending (parked until the queue settles),
 * and the revision of the last server rank each story landed.
 */
interface PriorityWriteBook {
  queue: PriorityWrite[];
  pending: Map<string, number>;
  held: Map<string, ServerRank>;
  landedRev: Map<string, number>;
  draining: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

/** Whether revision `rev` is newer than `than` — an unknown revision on either side counts as newer. */
function isNewerRev(rev: number | undefined, than: number | undefined): boolean {
  return rev === undefined || than === undefined || rev > than;
}

/** Put a server rank on screen and remember its revision. */
function landRank(
  dispatch: React.Dispatch<CodeAction>,
  book: PriorityWriteBook,
  itemId: string,
  { priority, rev }: ServerRank,
): void {
  if (rev !== undefined) book.landedRev.set(itemId, rev);
  const held = book.held.get(itemId);
  if (held !== undefined && !isNewerRev(held.rev, rev)) book.held.delete(itemId);
  dispatch({ type: 'patchStory', itemId, patch: { priority } });
}

/**
 * Land a server row's story patch (ALF-250). Its `priority` lands only when it is the newest the
 * tab has heard for that story — a reply and the Realtime stream (which carries every write, this
 * tab's own included) arrive in either order, and an echo can trail the reply to a LATER write, so
 * `rev` (`code_items.priority_rev`) decides, never the rank itself: ranks repeat. And while ANY
 * priority write of this tab's is queued or in flight, even a newer rank describes the Backlog
 * before the owner's latest click, so it's parked in `held` — for every story, not just the ones
 * written — to land together once the queue settles. A server respace renumbers every story, so
 * landing some ranks while the written stories keep the old scale would scramble the list.
 */
function landServerPatch(
  dispatch: React.Dispatch<CodeAction>,
  book: PriorityWriteBook,
  itemId: string,
  patch: Partial<CodeStory>,
  rev: number | undefined,
): void {
  if (!('priority' in patch)) {
    dispatch({ type: 'patchStory', itemId, patch });
    return;
  }
  const { priority = null, ...rest } = patch;
  dispatch({ type: 'patchStory', itemId, patch: rest });
  if (!isNewerRev(rev, book.landedRev.get(itemId))) return;
  if (book.pending.size > 0) {
    const held = book.held.get(itemId);
    if (held === undefined || isNewerRev(rev, held.rev)) book.held.set(itemId, { priority, rev });
    return;
  }
  landRank(dispatch, book, itemId, { priority, rev });
}

/**
 * Mutation actions for the code module — the optimistic + reconcile/rollback recipe
 * (data-flow skill), mirroring `tasks-store`.
 *
 * SEAM: `updateEpic` (notes + archive/un-archive) is a later addition. The reducer already
 * supports the moves it needs (`patchEpic`), so it slots in as a `useCodeActions` member without
 * further store surgery.
 */
export interface CodeActions {
  /** Optimistically add a project, then reconcile with the saved row. */
  createProject: (input: CreateProjectInput) => Promise<Project>;
  /** Optimistically add an epic (the `create_epic` RPC allocates its ref), then reconcile. */
  createEpic: (projectId: string, name: string) => Promise<Epic>;
  /**
   * Set the project's description — the owner's statement of what the project is and what work
   * belongs in it, written from the board header (ALF-179). `null` clears it. Optimistically
   * patched via the reducer's `patchProject`, then reconciled with the saved row, rolling the previous value back on error.
   */
  updateProjectDescription: (projectId: string, description: string | null) => Promise<void>;
  /**
   * The board toolbar's colour pick: a palette colour, or `null` for Automatic (the project's
   * creation-slot colour). Optimistic, so every coloured surface of the project changes at once;
   * a failed save rolls it back everywhere and toasts.
   */
  updateProjectColor: (projectId: string, color: ProjectColor | null) => Promise<void>;
  /**
   * Exclude a project from, or restore it to, the Dashboard's PR ratio (the card's ⋯ menu).
   * Optimistic, so the tick lands at once; a failed save rolls it back and toasts. Resolves only
   * once the server has the flag, so a caller can refetch the ratio knowing it will be honoured.
   */
  updateProjectPrRatioExclusion: (projectId: string, excluded: boolean) => Promise<void>;
  /**
   * Set the Claude Code cloud environment (name or id) the project's launch links preselect, from
   * the board header (ALF-279). `null` clears it. Optimistic, rolled back with a toast on failure.
   */
  updateProjectCloudEnvironment: (
    projectId: string,
    cloudEnvironment: string | null,
  ) => Promise<void>;
  /**
   * The gate from within the Code view: admit an item already known here to the
   * factory. Inserts an optimistic story card and reconciles with the allocated ref.
   */
  enterCodeModule: (itemId: string, projectId: string, epicId: string) => Promise<CodeStory>;
  /**
   * Admit an item that lives in the Tasks domain — an Inbox row, through the gate or its own
   * Dispatch — to the factory. Same RPC and same optimistic insert as `enterCodeModule`;
   * distinct name so the call site reads as the crossing between the two domains.
   */
  convertTaskToCode: (
    item: FactoryCandidate,
    projectId: string,
    epicId: string,
  ) => Promise<CodeStory>;
  /**
   * The epic conversion (ALF-129): turn a 1-deep code parent into a NEW epic plus one story
   * per child, in the children's display order. The
   * caller passes the children already in display order; the optimistic cards mirror the
   * server's bottom-up priority walk so they sort into the same slots the RPC reconciles to.
   * The parent's tasks-store settlement (`settleEpicConversion`) is the caller's, on success.
   */
  convertToCodeEpic: (
    parent: { id: string; title: string; notes: string | null },
    children: FactoryCandidate[],
    projectId: string,
  ) => Promise<api.ConvertedEpic>;
  /**
   * Create a brand-new story directly into an epic from the board's `+` (no inbox item).
   * Mints a temporary item id for the optimistic card (the real `item_id` is server-allocated,
   * unlike the gate where the item already exists), then reconciles by swapping the temp row
   * for the saved one — replacing `item_id` (temp → server uuid) along with the allocated ref.
   * The target project is derived from the epic, so the caller passes only the epic.
   * `requiresRefinement` is the dialog's checkbox: `false` lands the card in Ready for Dev
   * instead of Needs Refinement, optimistically and on the server.
   */
  createStory: (
    epicId: string,
    title: string,
    notes: string | null,
    requiresRefinement: boolean,
  ) => Promise<CodeStory>;
  /**
   * Edit an epic's header fields: `name` (inline rename), `notes` and `archived_at`
   * (set to archive, `null` to un-archive — archiving drops the epic off the active board).
   * Optimistically patches the epic via the reducer's `patchEpic`, then reconciles with the
   * saved row, rolling the touched fields back on error.
   */
  updateEpic: (
    epicId: string,
    patch: { name?: string; notes?: string | null; archived_at?: string | null },
  ) => Promise<void>;
  /**
   * Edit a code story's title (shown in the detail-modal header). The title lives on the `items` row, so this
   * PATCHes the item via `lib/api-client.updateItem` and reflects it on the board via the
   * reducer's `patchStory`, rolling back the prior title on error.
   */
  updateStoryTitle: (itemId: string, title: string) => Promise<void>;
  /**
   * Edit a code story's notes (shown in the detail-modal body). Notes live on the `items` row;
   * pass `null` to clear. PATCHes via `lib/api-client.updateItem` and optimistically reflects
   * the change via the reducer's `patchStory`, rolling back on error.
   */
  updateStoryNotes: (itemId: string, notes: string | null) => Promise<void>;
  /**
   * Transition a story to a new factory state, keyed by its `ref`. Optimistically
   * patches the card into its new swimlane, then reconciles with the saved row (rolling the
   * state back on error). Used by manual controls and as the write inside `openClaudeSession`.
   * `extra` carries companion fields like `blocked_reason` (the Block control).
   */
  updateCodeState: (
    ref: string,
    factoryState: CodeFactoryState,
    extra?: api.UpdateCodeStateExtra,
  ) => Promise<void>;
  /**
   * Record whether a story still needs a spec before it can be built — the "Needs refinement"
   * toggle in the detail modal. The flag is persisted in its own column, so the judgement
   * survives a state revert and a future automated dispatcher can query it.
   *
   * Clearing it also *moves* a story still sitting at `needs_refinement` into `ready_for_dev`
   * (and re-setting it moves a spec-less story back) — `refinementMarkTarget` owns that rule.
   * Unlike the "Skip to Development" launch, nothing opens: the story simply waits in Ready for
   * Dev until someone starts it.
   */
  setRefinementRequired: (ref: string, requiresRefinement: boolean) => Promise<void>;
  /**
   * Move a code story to a different epic in the same project, keyed by its `ref`. The board
   * re-homes the card the instant `epic_id` changes (`buildEpicBoard` filters on it).
   * Optimistically patches `epic_id` + the denormalised `epic_name`/`epic_ref`/
   * `epic_archived_at`/`epic_spec_path` (the board read carries these but the saved sidecar does
   * not, so they come from the target epic already in the store), then reconciles with the saved
   * row, rolling all five fields back on error. `epic_spec_path` moves with the story because it
   * is what puts the epic-context paragraph into that story's launch prompts — after a move the
   * prompts must point at the NEW epic's spec, not the old one's.
   */
  moveStoryToEpic: (ref: string, epicId: string) => Promise<void>;
  /**
   * The human launch: show-spinner → AWAIT the state write → copy the prompt to the clipboard →
   * open the prefilled Claude Code tab. Awaiting before `window.open` eliminates the "looks
   * launched but didn't persist" edge — the tab only opens once the transition is durable. The
   * clipboard copy is a paste-fallback for the mobile app, which opens the universal link but
   * drops the `q` prompt (a "Prompt copied to clipboard" toast confirms it). The URL is derived
   * from the story + its project (`lib/code/links`), so the detail modal reuses this verbatim.
   */
  openClaudeSession: (ref: string, phase: LaunchPhase) => Promise<void>;
  /**
   * The epic launch (the epic 3-dot menu): build the phase's URL from the epic + its project,
   * copy the prompt to the clipboard (the same mobile paste-fallback, toasted on success), then
   * open the prefilled tab. `epic-refinement` writes the epic spec; `epic-implementation`
   * one-shots that spec into code. Mirrors `openClaudeSession` MINUS the state write — epics have
   * no lifecycle, so neither phase has anything to await before opening.
   */
  openEpicSession: (epicId: string, phase: EpicLaunchPhase) => Promise<void>;
  /**
   * The Backlog's single-chevron nudge: swap `ref`'s and `neighbourRef`'s `priority` on screen at
   * once, and queue the same swap for the server. The view resolves which visible neighbour to
   * swap with. A ref that can't be resolved is a no-op.
   */
  reorderStory: (ref: string, neighbourRef: string) => void;
  /**
   * Jump `ref` past the whole Backlog's current extreme on screen at once — the `min-1` / `max+1`
   * the `move_code_priority` RPC computes — and queue the jump. A burst of jumps with nothing
   * queued between them syncs as ONE call, in the latest direction.
   */
  moveStory: (ref: string, toTop: boolean) => void;
  /**
   * Jump `ref` to the top/bottom of ITS OWN PROJECT (ALF-110) on screen at once — the midpoint
   * between the project's best/worst outstanding story and whichever story sits just past it, so
   * no other project's stories are disturbed — and queue the jump, coalescing like `moveStory`.
   */
  moveStoryInProject: (ref: string, toTop: boolean) => void;
  /**
   * Read one scope's finished stories (a project id, or `'all'`) and add the ones the store lacks.
   * Once per scope: a loaded or loading scope is not asked again, and a failed one is.
   */
  loadFinished: (scope: FinishedScope) => Promise<void>;
  /** Read a ticket's spec snapshot and recorded sessions, unless that spec version is cached. */
  loadStoryDetail: (ref: string) => Promise<void>;
  /** Read an epic's spec snapshot, unless that version is cached. */
  loadEpicSpec: (id: string) => Promise<void>;
  /**
   * Refetch the open code stories from the server and reconcile the STATUS fields (`factory_state`
   * plus the companions that move with it, the Worker-written spec and PR columns included — see
   * `codeStoryStatusPatch`) onto the stories already held, keyed by `item_id`. Fired on navigation
   * to a project board or the Backlog (ALF-69) so a status that drifted while this tab sat idle —
   * a realtime UPDATE dropped by a stale connection, or a move that landed while backgrounded —
   * reconciles the moment the user lands on a code view. Patches only statuses (not
   * title/priority/notes) on held rows and inserts any open story the tab lacks; a held open
   * story the reply leaves out has finished elsewhere, so it is asked for by id. A failed fetch
   * is swallowed, leaving the current data as-is.
   */
  refreshStatuses: () => Promise<void>;
}

interface CodeState {
  projects: Project[];
  epics: Epic[];
  stories: CodeStory[];
  /** Every recorded Claude Code session that names a ticket; read-only here, fed by realtime. */
  sessions: CodeSessionLink[];
}

type CodeAction =
  | { type: 'insertProject'; project: Project }
  | { type: 'replaceProject'; id: string; project: Project }
  | { type: 'patchProject'; id: string; patch: Partial<Project> }
  | { type: 'removeProject'; id: string }
  | { type: 'insertEpic'; epic: Epic }
  | { type: 'replaceEpic'; id: string; epic: Epic }
  | { type: 'patchEpic'; id: string; patch: Partial<Epic> }
  | { type: 'removeEpic'; id: string }
  | { type: 'insertStory'; story: CodeStory }
  | { type: 'replaceStory'; itemId: string; story: CodeStory }
  | { type: 'patchStory'; itemId: string; patch: Partial<CodeStory> }
  | { type: 'removeStory'; itemId: string }
  | { type: 'landMissing'; stories: CodeStory[] }
  | { type: 'reconcileStories'; stories: CodeStory[]; insertMissing: boolean }
  | { type: 'landSessions'; sessions: CodeSessionLink[] }
  | { type: 'landSession'; change: CodeSessionChange }
  | { type: 'dropSession'; sessionId: string | undefined };

/**
 * The read rows a tab lacks. A create still unanswered here is held under a temporary id, so the
 * saved row it made is matched by epic and title and left for the reply to bring in.
 */
function unheld(held: CodeStory[], read: CodeStory[]): CodeStory[] {
  const ids = new Set(held.map((s) => s.item_id));
  const creating = held.filter((s) => s.item_id !== null && isTempId(s.item_id));
  return read.filter(
    (story) =>
      !ids.has(story.item_id) &&
      !creating.some((s) => s.epic_id === story.epic_id && s.title === story.title),
  );
}

/**
 * Pure reducer over the code slices. Each `replace`/`patch`/`remove` is keyed by id
 * and is a no-op when the id is absent — the race rule: a reconcile for a row already
 * removed adds nothing back.
 */
export function codeReducer(state: CodeState, action: CodeAction): CodeState {
  switch (action.type) {
    case 'insertProject': {
      return { ...state, projects: [...state.projects, action.project] };
    }
    case 'replaceProject': {
      return {
        ...state,
        projects: state.projects.map((p) => (p.id === action.id ? action.project : p)),
      };
    }
    case 'patchProject': {
      return {
        ...state,
        projects: state.projects.map((p) => (p.id === action.id ? { ...p, ...action.patch } : p)),
      };
    }
    case 'removeProject': {
      return { ...state, projects: state.projects.filter((p) => p.id !== action.id) };
    }
    case 'insertEpic': {
      return { ...state, epics: [...state.epics, action.epic] };
    }
    case 'replaceEpic': {
      return { ...state, epics: state.epics.map((e) => (e.id === action.id ? action.epic : e)) };
    }
    case 'patchEpic': {
      return {
        ...state,
        epics: state.epics.map((e) => (e.id === action.id ? { ...e, ...action.patch } : e)),
      };
    }
    case 'removeEpic': {
      return { ...state, epics: state.epics.filter((e) => e.id !== action.id) };
    }
    case 'insertStory': {
      return { ...state, stories: [...state.stories, action.story] };
    }
    case 'replaceStory': {
      // A refresh may have inserted the saved row before its create's own reply landed: drop that
      // copy, so the reply leaves one card.
      const held = state.stories.some((s) => s.item_id === action.itemId);
      const stories = held
        ? state.stories.filter(
            (s) => s.item_id === action.itemId || s.item_id !== action.story.item_id,
          )
        : state.stories;
      return {
        ...state,
        stories: stories.map((s) => (s.item_id === action.itemId ? action.story : s)),
      };
    }
    case 'patchStory': {
      return {
        ...state,
        stories: state.stories.map((s) =>
          s.item_id === action.itemId ? { ...s, ...action.patch } : s,
        ),
      };
    }
    case 'removeStory': {
      return { ...state, stories: state.stories.filter((s) => s.item_id !== action.itemId) };
    }
    case 'landMissing': {
      // A read only adds: a held row is at least as fresh, and may have a write in flight.
      const missing = unheld(state.stories, action.stories);
      return missing.length === 0 ? state : { ...state, stories: [...state.stories, ...missing] };
    }
    case 'reconcileStories': {
      const fresh = new Map(action.stories.map((s) => [s.item_id, s]));
      const stories = state.stories.map((s) => {
        const next = fresh.get(s.item_id);
        return next === undefined ? s : { ...s, ...codeStoryStatusPatch(next) };
      });
      if (!action.insertMissing) return { ...state, stories };
      return { ...state, stories: [...stories, ...unheld(state.stories, action.stories)] };
    }
    case 'landSessions': {
      let sessions = state.sessions;
      for (const session of action.sessions) sessions = landSessionChange(sessions, session);
      return { ...state, sessions };
    }
    case 'landSession': {
      return { ...state, sessions: landSessionChange(state.sessions, action.change) };
    }
    case 'dropSession': {
      return { ...state, sessions: dropSession(state.sessions, action.sessionId) };
    }
    default: {
      return assertNever(action, 'code action');
    }
  }
}

/**
 * The sidecar fields a `code_items` row contributes to its flattened `CodeStory`. The single
 * source of truth for the sidecar→story projection: both `reconcileStory` (the optimistic
 * write path) and the realtime subscription (out-of-band Worker writes) patch a story through
 * this one mapping. Pure and exported so it's unit-testable on its own.
 */
export function codeItemToStoryPatch(row: CodeItemReply): Partial<CodeStory> {
  return {
    ref: row.ref,
    ref_number: row.ref_number,
    factory_state: row.factory_state,
    lane: row.lane,
    spec_path: row.spec_path,
    spec_sha: row.spec_sha,
    refinement_pr_url: row.refinement_pr_url,
    implementation_pr_url: row.implementation_pr_url,
    blocked_reason: row.blocked_reason,
    blocked_from: row.blocked_from,
    requires_refinement: row.requires_refinement,
    code_created_at: row.created_at,
    code_updated_at: row.updated_at,
    priority: row.priority,
  };
}

/** Reconcile the optimistic story with the server sidecar (real ref/ref_number/state). */
function reconcileStory(optimistic: CodeStory, saved: CodeItemReply): CodeStory {
  return { ...optimistic, ...codeItemToStoryPatch(saved) };
}

// The board reads the three slices through SEPARATE contexts (a deliberate re-render
// optimization: a projects-only consumer doesn't re-render when stories change), so each
// slice gets its own state context via the factory. The factory always pairs a state +
// actions context; we take the actions half from the projects pair and ignore the unused
// state halves of the epics/stories pairs.
const {
  StateContext: CodeProjectsContext,
  ActionsContext: CodeActionsContext,
  useStateValue: useProjectsValue,
  useActions: useCodeActionsValue,
} = createContextPair<Project[], CodeActions>('a CodeProvider');
const { StateContext: CodeEpicsContext, useStateValue: useEpicsValue } = createContextPair<
  Epic[],
  never
>('a CodeProvider');
const { StateContext: CodeStoriesContext, useStateValue: useStoriesValue } = createContextPair<
  CodeStory[],
  never
>('a CodeProvider');
const { StateContext: CodeSessionsContext, useStateValue: useSessionsValue } = createContextPair<
  CodeSessionLink[],
  never
>('a CodeProvider');

// Load states have contexts of their own, so a spec landing doesn't re-render the board.
const CodeFinishedContext = React.createContext<ReadonlyMap<FinishedScope, LoadState> | undefined>(
  undefined,
);
const CodeSpecsContext = React.createContext<ReadonlyMap<string, SpecEntry> | undefined>(undefined);

/** The provider's defaults for a mount that seeds none (stable, so nothing re-seeds). */
const NO_SESSIONS: CodeSessionLink[] = [];
const NO_SCOPES: readonly FinishedScope[] = [];
const NO_SPECS: SeededSpecs = {};

export function CodeProvider({
  initialProjects,
  initialEpics,
  initialStories,
  initialSessions = NO_SESSIONS,
  initialFinished = NO_SCOPES,
  initialSpecs = NO_SPECS,
  children,
}: {
  initialProjects: Project[];
  initialEpics: Epic[];
  initialStories: CodeStory[];
  /** Recorded sessions already in hand; otherwise they arrive with each ticket's detail. */
  initialSessions?: CodeSessionLink[] | undefined;
  /** The scopes whose finished stories `initialStories` already holds. */
  initialFinished?: readonly FinishedScope[] | undefined;
  /** Spec snapshots already in hand. */
  initialSpecs?: SeededSpecs | undefined;
  children: React.ReactNode;
}) {
  const [state, dispatch] = React.useReducer(codeReducer, {
    projects: initialProjects,
    epics: initialEpics,
    stories: initialStories,
    sessions: initialSessions,
  });

  // Latest state, readable inside the stable action closures so they can capture
  // pre-mutation rows for rollback without going stale (synced via an effect, not a
  // render-body write — actions fire from user events after commit, so it's current).
  // A layout effect, so it is current before any child's effect asks an action for a row that
  // landed in the same commit.
  const stateRef = React.useRef(state);
  React.useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);

  const landFinished = React.useCallback((stories: CodeStory[]) => {
    dispatch({ type: 'landMissing', stories });
  }, []);
  const landDetailSessions = React.useCallback((sessions: CodeSessionLink[]) => {
    dispatch({ type: 'landSessions', sessions });
  }, []);
  const { finished, specs, loadFinished, loadSpec, loadDetail } = useCodeLoads({
    initialFinished,
    initialSpecs,
    onStories: landFinished,
    onSessions: landDetailSessions,
  });

  const { showToast } = useToastActions();
  // The stable (`[]`) action closures surface a failed write as a toast (ALF-33). They can't
  // close over `showToast` directly (it would need to be a memo dep), so read it through a ref
  // synced by an effect — the same pattern as `stateRef`. The realtime effect below keeps using
  // `showToast` directly (it already depends on it).
  const showToastRef = React.useRef(showToast);
  React.useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  // Priority writes (ALF-250). Every priority write is RELATIVE to the order the server holds when
  // it runs — a swap trades two stories' current ranks, a jump lands past the current extreme —
  // while the screen has already moved on to the owner's latest click. So they share one queue, in
  // click order, sent one at a time (two in flight can land in either order, and swaps that share
  // a story don't commute); and while any write is still queued or in flight the screen keeps the
  // ranks it has, whatever the server says about any story meanwhile (`landServerPatch`).
  const priorityBookRef = React.useRef<PriorityWriteBook>({
    queue: [],
    pending: new Map(),
    held: new Map(),
    landedRev: new Map(),
    draining: false,
    timer: null,
  });
  React.useEffect(() => {
    const book = priorityBookRef.current;
    return () => {
      if (book.timer !== null) globalThis.clearTimeout(book.timer);
    };
  }, []);

  // Live swimlane updates. The webhook Worker (and any other device/tab) writes a story's
  // factory_state out of band, never touching this tab's store — so subscribe to the base
  // `code_items` table (you can't subscribe to the `v_code_stories` view the board reads)
  // and feed each UPDATE through the SAME sidecar→story projection the reconcile uses, less any
  // column the payload left out (an unchanged TOASTed spec arrives absent — `deliveredColumns`).
  // `patchStory` is keyed by `item_id` and a no-op when absent (the race rule). An open story
  // this tab doesn't hold is read by id and inserted; a finished one is ignored (a respace
  // touches every row). An echo of the user's own optimistic write re-applies identical values (idempotent) — except
  // a `priority` echo, which can trail a later click and so waits out the pending priority
  // writes (`landServerPatch`, ALF-250).
  React.useEffect(() => {
    const supabase = createClient();

    // Tab-title marker state for transitions that land while the tab is backgrounded.
    // Capture the original title once so the restore is exact and doesn't fight a route title.
    let savedTitle: string | null = null;
    let hiddenUpdates = 0;
    const restoreTitle = () => {
      if (savedTitle !== null) {
        document.title = savedTitle;
        savedTitle = null;
        hiddenUpdates = 0;
      }
    };
    const handleVisible = () => {
      if (!document.hidden) restoreTitle();
    };

    /**
     * An open story this tab lacks (one reopened, or created elsewhere): read it and add it. A
     * second UPDATE can arrive mid-read, so a reply for a row now held still brings its status.
     */
    const landUnheld = async (itemId: string) => {
      try {
        const stories = await api.listCodeByIds([itemId]);
        deploymentGate.land(() => {
          dispatch({ type: 'reconcileStories', stories, insertMissing: true });
        });
      } catch {
        // Silent: the next navigation's refresh picks it up.
      }
    };

    const handleUpdate = (payload: RealtimePostgresUpdatePayload<CodeItem>) => {
      const row = payload.new;
      // Compute the prior state BEFORE dispatching: a real external move is one whose stored
      // state differs from the incoming row. A self-write echo already set the new state
      // optimistically, so `previous === next` and nothing fires — the same idempotent-echo
      // reasoning that keeps the board stable (no flicker, no double notification).
      const previous = stateRef.current.stories.find((story) => story.item_id === row.item_id);
      const changedState = previous !== undefined && previous.factory_state !== row.factory_state;
      if (previous === undefined && !isFinished(row.factory_state)) void landUnheld(row.item_id);
      landServerPatch(
        dispatch,
        priorityBookRef.current,
        row.item_id,
        deliveredColumns(codeItemToStoryPatch(row)),
        row.priority_rev,
      );
      if (!changedState) return;

      const label = FACTORY_STATE_LABELS[row.factory_state];
      // Deep-link the alert to the story that moved (the same `?story=` seam the creation toast
      // uses), so the notification IS the way to the card — a move often lands while the user is
      // on another project's board, or in Tasks entirely. The link follows the incoming row's
      // project, not whatever board is on screen.
      showToast(
        `${row.ref} moved to ${label}`,
        'emphasis',
        storyBoardHref(row.project_id, row.ref),
      );
      // A glanceable marker for moves that arrive while the user is on another tab.
      if (document.hidden) {
        savedTitle ??= document.title;
        hiddenUpdates += 1;
        document.title =
          hiddenUpdates === 1
            ? `● ${row.ref} → ${label}`
            : `(${String(hiddenUpdates)}) updates · ${row.ref} → ${label}`;
      }
    };

    // The epic analogue: the Worker snapshots a merged epic-refinement spec onto the `epics` row
    // out of band, so patch the spec columns in as they arrive. SILENT — a story's toast exists
    // because a card visibly moves lanes; an epic spec landing moves nothing, it just makes the
    // menu's "View spec" item appear. Only the Worker-written columns are patched, so a local
    // rename/notes edit in flight is never clobbered by a stale value riding along on the payload.
    const handleEpicUpdate = (payload: RealtimePostgresUpdatePayload<Epic>) => {
      const row = payload.new;
      dispatch({
        type: 'patchEpic',
        id: row.id,
        patch: deliveredColumns({
          spec_path: row.spec_path,
          spec_sha: row.spec_sha,
          refinement_pr_url: row.refinement_pr_url,
        }),
      });
    };

    // A session's first prompt records it while its claude.ai tab has focus and this one sits
    // still, so no navigation reconcile would ever fetch it: push each change in. SILENT, like the
    // epic stream — a link appearing in the detail is all there is to see.
    const handleSessionChange = (payload: RealtimePostgresChangesPayload<CodeSessionChange>) => {
      if (payload.eventType === 'DELETE') {
        dispatch({ type: 'dropSession', sessionId: payload.old.session_id });
        return;
      }
      dispatch({ type: 'landSession', change: payload.new });
    };

    /** Pushed data waits, as every read does, while a deployment check is due (lib/deployment). */
    const landing =
      <T,>(handle: (payload: T) => void) =>
      (payload: T) => {
        deploymentGate.land(() => {
          handle(payload);
        });
      };

    const channel = supabase
      .channel('code_items')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'code_items' },
        landing(handleUpdate),
      );

    const epicsChannel = supabase
      .channel('epics')
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'epics' },
        landing(handleEpicUpdate),
      );

    const sessionsChannel = supabase
      .channel('code_sessions')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'code_sessions' },
        landing(handleSessionChange),
      );

    const cancelJoin = joinWhenAuthenticated(supabase.realtime, () => {
      channel.subscribe();
      epicsChannel.subscribe();
      sessionsChannel.subscribe();
    });

    document.addEventListener('visibilitychange', handleVisible);
    window.addEventListener('focus', handleVisible);

    return () => {
      cancelJoin();
      void supabase.removeChannel(channel);
      void supabase.removeChannel(epicsChannel);
      void supabase.removeChannel(sessionsChannel);
      document.removeEventListener('visibilitychange', handleVisible);
      window.removeEventListener('focus', handleVisible);
      restoreTitle();
    };
  }, [showToast]);

  const actions = React.useMemo<CodeActions>(() => {
    /**
     * The optimistic write behind every project-settings field the owner edits in place: apply
     * `patch` at once, send it as the PATCH body, then settle on the saved row's `fields` — or
     * roll back to the previous row's and toast `failure`. Throws when the project isn't loaded.
     */
    async function patchProjectSettings(
      projectId: string,
      patch: Partial<Project> & api.UpdateProjectInput,
      fields: (project: Project) => Partial<Project>,
      failure: string,
    ): Promise<void> {
      const previous = stateRef.current.projects.find((p) => p.id === projectId);
      if (previous === undefined) {
        throw new Error(`Project ${projectId} not found in the code store`);
      }
      const rollback = fields(previous);
      await runOptimisticMutation({
        optimistic: () => {
          dispatch({ type: 'patchProject', id: projectId, patch });
        },
        apiCall: () => api.updateProject(projectId, patch),
        reconcile: (saved) => {
          dispatch({ type: 'patchProject', id: projectId, patch: fields(saved) });
        },
        rollback: () => {
          dispatch({ type: 'patchProject', id: projectId, patch: rollback });
        },
        onError: () => {
          showToastRef.current(failure);
        },
      });
    }

    // ── Priority writes (ALF-250) — see `priorityBookRef` ──────────────────────────────────

    /** Queue a priority write the screen already shows, and (re)arm the sync. */
    function queuePriorityWrite(write: PriorityWrite) {
      const book = priorityBookRef.current;
      for (const { itemId } of write.touched) {
        book.pending.set(itemId, (book.pending.get(itemId) ?? 0) + 1);
      }
      book.queue.push(write);
      scheduleSync();
    }

    /**
     * Queue a jump — or, when the last write still waiting is the same jump of the same story,
     * just turn it to the latest direction: a jump is idempotent in its direction, so a burst
     * costs one call, and its rollback keeps the rank from before the burst's first click.
     */
    function queueJump(
      kind: 'move' | 'moveInProject',
      ref: string,
      toTop: boolean,
      touched: TouchedStory,
    ) {
      const book = priorityBookRef.current;
      const last = book.queue.at(-1);
      if (last?.kind === kind && last.ref === ref) {
        last.toTop = toTop;
        scheduleSync();
        return;
      }
      queuePriorityWrite({ kind, ref, toTop, touched: [touched] });
    }

    /** Sync once the clicks pause, so a burst of jumps coalesces before any of it is sent. */
    function scheduleSync() {
      const book = priorityBookRef.current;
      if (book.timer !== null) globalThis.clearTimeout(book.timer);
      book.timer = globalThis.setTimeout(() => {
        book.timer = null;
        void drainPriorityWrites();
      }, PRIORITY_SYNC_DEBOUNCE_MS);
    }

    function sendPriorityWrite(write: PriorityWrite): Promise<CodeItemReply[]> {
      switch (write.kind) {
        case 'reorder': {
          return api.reorderCode(write.ref, write.neighbourRef);
        }
        case 'move': {
          return api.moveCode(write.ref, write.toTop);
        }
        case 'moveInProject': {
          return api.moveCodeInProject(write.ref, write.toTop);
        }
        default: {
          return assertNever(write, 'priority write');
        }
      }
    }

    /** Send the queue one write at a time, in click order — each runs against what the last left. */
    async function drainPriorityWrites() {
      const book = priorityBookRef.current;
      if (book.draining) return;
      book.draining = true;
      try {
        for (let write = book.queue.shift(); write !== undefined; write = book.queue.shift()) {
          let rows: CodeItemReply[];
          try {
            rows = await sendPriorityWrite(write);
          } catch {
            abandonPriorityWrites(write);
            return;
          }
          releasePriorityWrites([write]);
          const touched = new Set(write.touched.map(({ itemId }) => itemId));
          for (const row of rows) {
            // A row the write didn't touch is in the reply only for its rank — its other columns
            // may be older than an echo already landed.
            const patch = touched.has(row.item_id)
              ? codeItemToStoryPatch(row)
              : { priority: row.priority };
            landServerPatch(dispatch, book, row.item_id, patch, row.priority_rev);
          }
          landHeldPriorities();
        }
      } finally {
        book.draining = false;
      }
    }

    /** These writes no longer hold their stories' ranks. */
    function releasePriorityWrites(writes: PriorityWrite[]) {
      const { pending } = priorityBookRef.current;
      for (const { itemId } of writes.flatMap((write) => write.touched)) {
        const left = (pending.get(itemId) ?? 1) - 1;
        if (left === 0) pending.delete(itemId);
        else pending.set(itemId, left);
      }
    }

    /** Once nothing is pending, every story takes the newest rank the server gave it meanwhile. */
    function landHeldPriorities() {
      const book = priorityBookRef.current;
      if (book.pending.size > 0) return;
      const parked = [...book.held];
      book.held.clear();
      for (const [itemId, held] of parked) {
        if (isNewerRev(held.rev, book.landedRev.get(itemId)))
          landRank(dispatch, book, itemId, held);
      }
    }

    /**
     * A write failed: it and everything queued behind it (applied on top of it, never sent) are
     * undone, newest first so each rollback restores exactly what its own click changed.
     */
    function abandonPriorityWrites(failed: PriorityWrite) {
      const undone = [failed, ...priorityBookRef.current.queue.splice(0)];
      for (let index = undone.length - 1; index >= 0; index -= 1) {
        for (const { itemId, before } of undone[index]?.touched ?? []) {
          dispatch({ type: 'patchStory', itemId, patch: { priority: before } });
        }
      }
      releasePriorityWrites(undone);
      landHeldPriorities();
      showToastRef.current(
        failed.kind === 'reorder' ? "Couldn't reorder story" : "Couldn't move story",
      );
    }

    // Shared insert-optimistic-then-reconcile path for both entry points (an item already
    // known to the Code view, and one crossing from Tasks), so neither relies on `this`.
    async function admitToFactory(
      item: FactoryCandidate,
      projectId: string,
      epicId: string,
    ): Promise<CodeStory> {
      const { projects, epics } = stateRef.current;
      const project = projects.find((p) => p.id === projectId);
      const epic = epics.find((e) => e.id === epicId);
      if (project === undefined || epic === undefined) {
        // Can't build the optimistic card without its project/epic — should not happen
        // from the Code view, where both are seeded. Surface as an error.
        throw new Error('Project or epic missing from the code store');
      }
      // A gated item's TITLE decides whether it is refined at all (ALF-215): a `Bug:` / `Spike:`
      // task is admitted straight into Ready for Dev, so the card lands in the lane the server
      // will confirm rather than hopping across the board on reconcile.
      const requiresRefinement = requiresRefinementFor(item.title, true);
      // Land the optimistic card at the top of its PROJECT (ALF-110), matching the server.
      const optimistic = {
        ...makeOptimisticStory(item, project, epic),
        priority: topOfProjectPriority(stateRef.current.stories, projectId),
        requires_refinement: requiresRefinement,
        factory_state: requiresRefinement
          ? ('needs_refinement' as const)
          : ('ready_for_dev' as const),
      };
      let reconciled: CodeStory = optimistic;
      await runOptimisticMutation({
        optimistic: () => {
          dispatch({ type: 'insertStory', story: optimistic });
        },
        apiCall: () => api.enterCodeModule(item.id, projectId, epicId, requiresRefinement),
        reconcile: (saved) => {
          reconciled = reconcileStory(optimistic, saved);
          dispatch({ type: 'replaceStory', itemId: item.id, story: reconciled });
        },
        rollback: () => {
          dispatch({ type: 'removeStory', itemId: item.id });
        },
        onError: () => {
          showToastRef.current("Couldn't send to Code module");
        },
      });
      return reconciled;
    }

    // Shared optimistic state transition, so `openClaudeSession` reuses it without
    // relying on `this` (matching `admitToFactory`'s extraction rationale above).
    async function transitionState(
      ref: string,
      factoryState: CodeFactoryState,
      extra: api.UpdateCodeStateExtra,
      // The caller's error-toast copy (ALF-33): the manual `updateCodeState` and the launch
      // (`openClaudeSession`) share this transition but read differently when they fail.
      errorMessage: string,
    ): Promise<void> {
      const previous = stateRef.current.stories.find((s) => s.ref === ref);
      if (previous === undefined) {
        throw new Error(`Code story ${ref} not found in the code store`);
      }
      // `v_code_stories` is a view, so its generated row type is all-nullable; a seeded story
      // always has a real item_id (the inner-join guarantee), but narrow it for the dispatch
      // key the reducer expects.
      const itemId = previous.item_id;
      if (itemId === null) {
        throw new Error(`Code story ${ref} has no item_id`);
      }
      // Capture the fields a transition touches so a failure restores exactly them.
      const rollback: Partial<CodeStory> = {
        factory_state: previous.factory_state,
        blocked_reason: previous.blocked_reason,
        blocked_from: previous.blocked_from,
        requires_refinement: previous.requires_refinement,
      };
      // Predict the server's `blocked_from` with the same rule the route applies, so the card
      // lands in (or leaves) the right lane on the optimistic pass rather than after the round-trip.
      const optimistic: Partial<CodeStory> = {
        factory_state: factoryState,
        blocked_from: nextBlockedFrom(previous, factoryState),
      };
      if (extra.blocked_reason !== undefined) optimistic.blocked_reason = extra.blocked_reason;
      if (extra.requires_refinement !== undefined) {
        optimistic.requires_refinement = extra.requires_refinement;
      }
      await runOptimisticMutation({
        optimistic: () => {
          dispatch({ type: 'patchStory', itemId, patch: optimistic });
        },
        apiCall: () => api.updateCodeState(ref, factoryState, extra),
        reconcile: (saved) => {
          dispatch({
            type: 'patchStory',
            itemId,
            patch: {
              factory_state: saved.factory_state,
              blocked_reason: saved.blocked_reason,
              blocked_from: saved.blocked_from,
              requires_refinement: saved.requires_refinement,
              code_updated_at: saved.updated_at,
            },
          });
        },
        rollback: () => {
          dispatch({ type: 'patchStory', itemId, patch: rollback });
        },
        onError: () => {
          showToastRef.current(errorMessage);
        },
      });
    }

    return {
      loadFinished,
      loadStoryDetail(ref) {
        const story = stateRef.current.stories.find((s) => s.ref === ref);
        // A card still being created has no saved row to ask about.
        if (story?.item_id == null || isTempId(story.item_id)) return Promise.resolve();
        return loadDetail(story.item_id, ref, story.spec_sha);
      },
      loadEpicSpec(id) {
        const epic = stateRef.current.epics.find((e) => e.id === id);
        if (epic === undefined || isTempId(id)) return Promise.resolve();
        return loadSpec({
          id,
          sha: epic.spec_sha,
          fetch: async () => {
            const spec = await api.fetchEpicSpec(id);
            return { sha: spec.spec_sha, text: spec.spec_markdown };
          },
        });
      },
      async createProject(input) {
        const optimistic = makeOptimisticProject(input);
        dispatch({ type: 'insertProject', project: optimistic });
        try {
          const saved = await api.createProject(input);
          dispatch({ type: 'replaceProject', id: optimistic.id, project: saved });
          return saved;
        } catch (error) {
          dispatch({ type: 'removeProject', id: optimistic.id });
          showToastRef.current("Couldn't create project");
          throw error;
        }
      },
      async updateProjectDescription(projectId, description) {
        await patchProjectSettings(
          projectId,
          { description },
          (project) => ({ description: project.description }),
          "Couldn't save the project description",
        );
      },
      async updateProjectColor(projectId, color) {
        await patchProjectSettings(
          projectId,
          { color },
          (project) => ({ color: project.color }),
          "Couldn't save the project color",
        );
      },
      async updateProjectPrRatioExclusion(projectId, excluded) {
        await patchProjectSettings(
          projectId,
          { exclude_from_pr_ratio: excluded },
          (project) => ({ exclude_from_pr_ratio: project.exclude_from_pr_ratio }),
          "Couldn't save the PR ratio exclusion",
        );
      },
      async updateProjectCloudEnvironment(projectId, cloudEnvironment) {
        await patchProjectSettings(
          projectId,
          { cloud_environment: cloudEnvironment },
          (project) => ({ cloud_environment: project.cloud_environment }),
          "Couldn't save the cloud environment",
        );
      },
      async createEpic(projectId, name) {
        const optimistic = makeOptimisticEpic(projectId, name);
        dispatch({ type: 'insertEpic', epic: optimistic });
        try {
          const saved = await api.createEpic(projectId, name);
          dispatch({ type: 'replaceEpic', id: optimistic.id, epic: saved });
          return saved;
        } catch (error) {
          dispatch({ type: 'removeEpic', id: optimistic.id });
          showToastRef.current("Couldn't create epic");
          throw error;
        }
      },
      enterCodeModule(itemId, projectId, epicId) {
        const story = stateRef.current.stories.find((s) => s.item_id === itemId);
        const item = {
          id: itemId,
          title: story?.title ?? '',
          notes: story?.notes ?? null,
          source_url: story?.source_url ?? null,
          created_by_agent: story?.created_by_agent ?? false,
          source_session_id: story?.source_session_id ?? null,
        };
        return admitToFactory(item, projectId, epicId);
      },
      convertTaskToCode(item, projectId, epicId) {
        return admitToFactory(item, projectId, epicId);
      },
      async convertToCodeEpic(parent, children, projectId) {
        const project = stateRef.current.projects.find((p) => p.id === projectId);
        if (project === undefined) {
          throw new Error(`Project ${projectId} not found in the code store`);
        }
        // The epic IS the parent: its title and notes carry over (the real ref reconciles in).
        const optimisticEpic: Epic = {
          ...makeOptimisticEpic(projectId, parent.title),
          notes: parent.notes,
        };
        // Mirror the RPC's bottom-up walk: fold topOfProjectPriority over the children in
        // REVERSE display order, appending each pseudo-story to the local list as it goes, so
        // each lands above the one before it and the optimistic cards sort into the same slots
        // the server reconciles to (first child highest).
        const localStories = [...stateRef.current.stories];
        const priorityByChildId = new Map<string, number>();
        for (let index = children.length - 1; index >= 0; index -= 1) {
          const child = children[index];
          if (child === undefined) continue;
          const priority = topOfProjectPriority(localStories, projectId);
          priorityByChildId.set(child.id, priority);
          localStories.push({
            ...makeOptimisticStory(child, project, optimisticEpic),
            priority,
          });
        }
        const optimisticStories = children.map((child) => ({
          ...makeOptimisticStory(child, project, optimisticEpic),
          priority: priorityByChildId.get(child.id) ?? 0,
        }));
        let result: api.ConvertedEpic = { epic: optimisticEpic, stories: [] };
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'insertEpic', epic: optimisticEpic });
            for (const story of optimisticStories) {
              dispatch({ type: 'insertStory', story });
            }
          },
          apiCall: () => api.convertToCodeEpic(parent.id, projectId),
          reconcile: (saved) => {
            dispatch({ type: 'replaceEpic', id: optimisticEpic.id, epic: saved.epic });
            for (const sidecar of saved.stories) {
              const optimistic = optimisticStories.find((s) => s.item_id === sidecar.item_id);
              if (optimistic === undefined) continue;
              // The optimistic card points at the TEMP epic id, so the sidecar projection
              // alone isn't enough — re-home it onto the saved epic (id + the denormalised
              // ref; name/notes/archived_at already mirror the parent).
              dispatch({
                type: 'replaceStory',
                itemId: sidecar.item_id,
                story: {
                  ...reconcileStory(optimistic, sidecar),
                  epic_id: saved.epic.id,
                  epic_ref: saved.epic.ref,
                },
              });
            }
            result = saved;
          },
          rollback: () => {
            dispatch({ type: 'removeEpic', id: optimisticEpic.id });
            for (const child of children) {
              dispatch({ type: 'removeStory', itemId: child.id });
            }
          },
          onError: () => {
            showToastRef.current("Couldn't create epic");
          },
        });
        return result;
      },
      async createStory(epicId, title, notes, requested) {
        // A `Bug:` / `Spike:` title clears the mark whatever the dialog passed (ALF-215) — the
        // dialog locks its checkbox off for one, and this is the guarantee behind that.
        const requiresRefinement = requiresRefinementFor(title, requested);
        const { projects, epics } = stateRef.current;
        const epic = epics.find((e) => e.id === epicId);
        if (epic === undefined) {
          throw new Error(`Epic ${epicId} not found in the code store`);
        }
        const project = projects.find((p) => p.id === epic.project_id);
        if (project === undefined) {
          throw new Error(`Project ${epic.project_id} not found in the code store`);
        }
        // The item is server-allocated, so the optimistic card carries a TEMP item id that
        // the reconcile swaps for the real uuid (unlike the gate, where the item exists).
        const tempItemId = tempId();
        // Land the optimistic card at the top of its PROJECT (ALF-110), matching the server.
        // An unchecked "Needs refinement" box lands it in Ready for Dev, so the card appears in
        // the lane the server will confirm rather than jumping across the board on reconcile.
        const optimistic = {
          ...makeOptimisticStory(
            {
              id: tempItemId,
              title,
              notes,
              source_url: null,
              created_by_agent: false,
              source_session_id: null,
            },
            project,
            epic,
          ),
          priority: topOfProjectPriority(stateRef.current.stories, epic.project_id),
          requires_refinement: requiresRefinement,
          factory_state: requiresRefinement
            ? ('needs_refinement' as const)
            : ('ready_for_dev' as const),
        };
        let reconciled: CodeStory = optimistic;
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'insertStory', story: optimistic });
          },
          apiCall: () =>
            api.createCodeStory(epic.project_id, epicId, title, notes, requiresRefinement),
          reconcile: (saved) => {
            // Reconcile the sidecar fields AND replace the temp item_id with the server uuid
            // (the temp-id row is keyed out via `replaceStory`'s itemId).
            reconciled = { ...reconcileStory(optimistic, saved), item_id: saved.item_id };
            dispatch({ type: 'replaceStory', itemId: tempItemId, story: reconciled });
          },
          rollback: () => {
            dispatch({ type: 'removeStory', itemId: tempItemId });
          },
          onError: () => {
            showToastRef.current("Couldn't create story");
          },
        });
        return reconciled;
      },
      updateCodeState(ref, factoryState, extra = {}) {
        return transitionState(ref, factoryState, extra, "Couldn't update story");
      },
      async setRefinementRequired(ref, requiresRefinement) {
        const story = stateRef.current.stories.find((s) => s.ref === ref);
        if (story === undefined) {
          throw new Error(`Code story ${ref} not found in the code store`);
        }
        // Reuse the one transition path rather than growing a parallel write. The target is
        // usually the state the story is already in, so this is often a deliberate no-op write
        // on `factory_state` — one code path for the moving and non-moving cases alike.
        return transitionState(
          ref,
          refinementMarkTarget(story, requiresRefinement),
          { requires_refinement: requiresRefinement },
          "Couldn't update refinement",
        );
      },
      async moveStoryToEpic(ref, epicId) {
        const story = stateRef.current.stories.find((s) => s.ref === ref);
        if (story === undefined) {
          throw new Error(`Code story ${ref} not found in the code store`);
        }
        // `v_code_stories` is a view (all-nullable row type); a seeded story always has a real
        // item_id (the inner-join guarantee), but narrow it for the dispatch key.
        const itemId = story.item_id;
        if (itemId === null) {
          throw new Error(`Code story ${ref} has no item_id`);
        }
        const target = stateRef.current.epics.find((e) => e.id === epicId);
        if (target === undefined) {
          throw new Error(`Epic ${epicId} not found in the code store`);
        }
        // The board read carries denormalised epic fields the saved sidecar does NOT return,
        // so source them from the target epic in the store and capture the prior values for
        // rollback.
        const rollback: Partial<CodeStory> = {
          epic_id: story.epic_id,
          epic_name: story.epic_name,
          epic_ref: story.epic_ref,
          epic_archived_at: story.epic_archived_at,
          epic_spec_path: story.epic_spec_path,
        };
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({
              type: 'patchStory',
              itemId,
              patch: {
                epic_id: target.id,
                epic_name: target.name,
                epic_ref: target.ref,
                epic_archived_at: target.archived_at,
                epic_spec_path: target.spec_path,
              },
            });
          },
          apiCall: () => api.moveCodeEpic(ref, epicId),
          reconcile: (saved) => {
            // The saved sidecar confirms only epic_id (+ the timestamp); the denormalised
            // name/ref/archived_at/spec_path were already applied from the store's epic.
            dispatch({
              type: 'patchStory',
              itemId,
              patch: { epic_id: saved.epic_id, code_updated_at: saved.updated_at },
            });
          },
          rollback: () => {
            dispatch({ type: 'patchStory', itemId, patch: rollback });
          },
          onError: () => {
            showToastRef.current("Couldn't move story");
          },
        });
      },
      async updateEpic(epicId, patch) {
        const previous = stateRef.current.epics.find((e) => e.id === epicId);
        if (previous === undefined) {
          throw new Error(`Epic ${epicId} not found in the code store`);
        }
        // Capture exactly the fields this patch touches so a failure restores only them.
        const rollback: Partial<Epic> = {};
        const optimistic: Partial<Epic> = {};
        if (patch.name !== undefined) {
          rollback.name = previous.name;
          optimistic.name = patch.name;
        }
        if (patch.notes !== undefined) {
          rollback.notes = previous.notes;
          optimistic.notes = patch.notes;
        }
        if (patch.archived_at !== undefined) {
          rollback.archived_at = previous.archived_at;
          optimistic.archived_at = patch.archived_at;
        }
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patchEpic', id: epicId, patch: optimistic });
          },
          apiCall: () => api.updateEpic(epicId, patch),
          reconcile: (saved) => {
            dispatch({
              type: 'patchEpic',
              id: epicId,
              patch: { name: saved.name, notes: saved.notes, archived_at: saved.archived_at },
            });
          },
          rollback: () => {
            dispatch({ type: 'patchEpic', id: epicId, patch: rollback });
          },
          onError: () => {
            showToastRef.current("Couldn't save epic");
          },
        });
      },
      async updateStoryTitle(itemId, title) {
        const previous = stateRef.current.stories.find((s) => s.item_id === itemId);
        if (previous === undefined) {
          throw new Error(`Code story ${itemId} not found in the code store`);
        }
        const rollback: Partial<CodeStory> = { title: previous.title };
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patchStory', itemId, patch: { title } });
          },
          apiCall: () => api.updateItem(itemId, { title }),
          reconcile: (saved) => {
            dispatch({ type: 'patchStory', itemId, patch: { title: saved.title } });
          },
          rollback: () => {
            dispatch({ type: 'patchStory', itemId, patch: rollback });
          },
          onError: () => {
            showToastRef.current("Couldn't save title");
          },
        });
        // The kind is derived from the title, so a rename can strand a story in a lane its new
        // kind can't occupy (ALF-215). Settle that as a SECOND write, once the title is saved:
        // it reuses the one transition path, and a lane move that failed would otherwise roll
        // back a title the user did successfully change.
        const move = renameStateChange(previous, title);
        const ref = previous.ref;
        if (move === null || ref === null) return;
        await transitionState(
          ref,
          move.factory_state,
          { requires_refinement: move.requires_refinement },
          "Couldn't update refinement",
        );
      },
      async updateStoryNotes(itemId, notes) {
        const previous = stateRef.current.stories.find((s) => s.item_id === itemId);
        if (previous === undefined) {
          throw new Error(`Code story ${itemId} not found in the code store`);
        }
        const rollback: Partial<CodeStory> = { notes: previous.notes };
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patchStory', itemId, patch: { notes } });
          },
          apiCall: () => api.updateItem(itemId, { notes }),
          reconcile: (saved) => {
            dispatch({ type: 'patchStory', itemId, patch: { notes: saved.notes } });
          },
          rollback: () => {
            dispatch({ type: 'patchStory', itemId, patch: rollback });
          },
          onError: () => {
            showToastRef.current("Couldn't save notes");
          },
        });
      },
      async openClaudeSession(ref, phase) {
        const story = stateRef.current.stories.find((s) => s.ref === ref);
        if (story === undefined) {
          throw new Error(`Code story ${ref} not found in the code store`);
        }
        const project = stateRef.current.projects.find((p) => p.id === story.project_id);
        if (project === undefined) {
          throw new Error(`Project for story ${ref} missing from the code store`);
        }
        // Build the prefill URL up front (pure, from stored data) so a write failure leaves
        // nothing half-done. Await the transition BEFORE opening — the tab only appears once
        // the move is durable.
        const buildUrlForPhase: Record<LaunchPhase, () => string> = {
          refinement: () => buildRefinementUrl(project, story),
          // Which development prompt applies depends on whether a spec was ever committed, not
          // on the lane alone — a story can reach `ready_for_dev` without one.
          implementation: () => buildDevelopmentUrl(project, story),
          bypass: () => buildBypassUrl(project, story),
          spike: () => buildSpikeUrl(project, story),
          bug: () => buildBugUrl(project, story),
        };
        const url = buildUrlForPhase[phase]();
        const prompt = promptFromLaunchUrl(url);
        // Pressing "Skip to Development" IS declaring that no refinement is needed, so it
        // records the same mark the modal toggle would — both routes leave identical rows. A
        // spike is the same judgement arrived at differently: it is never refined, so the launch
        // records the flag honestly rather than leaving a promise of a spec that never comes.
        await transitionState(
          ref,
          LAUNCH_TARGET_STATE[phase],
          NO_SPEC_PHASES.has(phase) ? { requires_refinement: false } : {},
          "Couldn't start session",
        );
        // The link prefills the prompt on web + desktop, but the mobile Claude app opens the
        // universal link with the composer EMPTY (it drops the `q` param). Copy the prompt to the
        // clipboard as a paste-fallback and confirm it with a toast so a phone user can just paste.
        // Start the copy before `window.open` so the write runs under the same user gesture, and
        // await it only to decide whether to confirm (a failed/absent clipboard shows no toast).
        const copied = copyToClipboard(prompt);
        window.open(url, '_blank');
        if (await copied) showToastRef.current('Prompt copied to clipboard');
      },
      async openEpicSession(epicId, phase) {
        const epic = stateRef.current.epics.find((e) => e.id === epicId);
        if (epic === undefined) {
          throw new Error(`Epic ${epicId} not found in the code store`);
        }
        const project = stateRef.current.projects.find((p) => p.id === epic.project_id);
        if (project === undefined) {
          throw new Error(`Project for epic ${epic.ref} missing from the code store`);
        }
        const buildUrlForPhase: Record<EpicLaunchPhase, () => string> = {
          'epic-refinement': () => buildEpicRefinementUrl(project, epic),
          'epic-implementation': () => buildEpicImplementationUrl(project, epic),
        };
        const url = buildUrlForPhase[phase]();
        // Same clipboard paste-fallback as the story launch (the mobile app drops `q`), started
        // before `window.open` so the write runs under the same user gesture.
        const copied = copyToClipboard(promptFromLaunchUrl(url));
        window.open(url, '_blank');
        if (await copied) showToastRef.current('Prompt copied to clipboard');
      },
      reorderStory(ref, neighbourRef) {
        const { stories } = stateRef.current;
        const a = stories.find((s) => s.ref === ref);
        const b = stories.find((s) => s.ref === neighbourRef);
        // `v_code_stories` is a view (all-nullable row type); a seeded story always has a real
        // item_id (the inner-join guarantee), but narrow it for the dispatch keys.
        if (a === undefined || b === undefined || a.item_id === null || b.item_id === null) return;
        // Swap: each story takes the other's priority (the same exchange the RPC does).
        dispatch({ type: 'patchStory', itemId: a.item_id, patch: { priority: b.priority } });
        dispatch({ type: 'patchStory', itemId: b.item_id, patch: { priority: a.priority } });
        queuePriorityWrite({
          kind: 'reorder',
          ref,
          neighbourRef,
          touched: [
            { itemId: a.item_id, before: a.priority },
            { itemId: b.item_id, before: b.priority },
          ],
        });
      },
      moveStory(ref, toTop) {
        const { stories } = stateRef.current;
        const target = stories.find((s) => s.ref === ref);
        const itemId = target?.item_id ?? null;
        if (target === undefined || itemId === null) return;
        // Compute the optimistic extreme over the OTHER held stories, as the RPC does over all of
        // them (min-1 to the top, max+1 to the bottom), so the row re-sorts immediately. Unloaded
        // finished ranks can move the number, never the order among loaded rows.
        const priorities = stories.filter((s) => s.item_id !== itemId).map((s) => s.priority ?? 0);
        // Mirror the RPC's `coalesce(min/max(priority), 0) ± 1` (0 when this is the only story).
        const extreme =
          priorities.length === 0 ? 0 : toTop ? Math.min(...priorities) : Math.max(...priorities);
        dispatch({
          type: 'patchStory',
          itemId,
          patch: { priority: toTop ? extreme - 1 : extreme + 1 },
        });
        queueJump('move', ref, toTop, { itemId, before: target.priority });
      },
      moveStoryInProject(ref, toTop) {
        const { stories } = stateRef.current;
        const target = stories.find((s) => s.ref === ref);
        const itemId = target?.item_id ?? null;
        const projectId = target?.project_id ?? null;
        if (target === undefined || itemId === null || projectId === null) return;
        const nextPriority = projectMovePriority(stories, itemId, projectId, toTop);
        dispatch({ type: 'patchStory', itemId, patch: { priority: nextPriority } });
        queueJump('moveInProject', ref, toTop, { itemId, before: target.priority });
      },
      async refreshStatuses() {
        try {
          const open = await api.listCode();
          const openIds = new Set(open.map((story) => story.item_id));
          // A held open story the reply leaves out has finished elsewhere.
          const left = stateRef.current.stories.flatMap((story) =>
            story.item_id === null ||
            isTempId(story.item_id) ||
            isFinished(story.factory_state) ||
            openIds.has(story.item_id)
              ? []
              : [story.item_id],
          );
          dispatch({ type: 'reconcileStories', stories: open, insertMissing: true });
          if (left.length === 0) return;
          const stragglers = await api.listCodeByIds(left);
          dispatch({ type: 'reconcileStories', stories: stragglers, insertMissing: false });
        } catch {
          // A background reconcile fired by navigation — on failure keep the seeded/realtime
          // data as-is and stay silent (no rollback, no toast); the next navigation retries.
        }
      },
    };
  }, [loadFinished, loadSpec, loadDetail]);

  return (
    <CodeActionsContext.Provider value={actions}>
      <CodeProjectsContext.Provider value={state.projects}>
        <CodeEpicsContext.Provider value={state.epics}>
          <CodeStoriesContext.Provider value={state.stories}>
            <CodeSessionsContext.Provider value={state.sessions}>
              <CodeFinishedContext.Provider value={finished}>
                <CodeSpecsContext.Provider value={specs}>{children}</CodeSpecsContext.Provider>
              </CodeFinishedContext.Provider>
            </CodeSessionsContext.Provider>
          </CodeStoriesContext.Provider>
        </CodeEpicsContext.Provider>
      </CodeProjectsContext.Provider>
    </CodeActionsContext.Provider>
  );
}

/** Read the project list, in store order. Throws outside a CodeProvider. */
export function useProjects(): Project[] {
  return useProjectsValue('useProjects');
}

/**
 * A project's Backlog rank: the best (lowest) priority across its OUTSTANDING stories (done and
 * abandoned excluded, like the epic rank — ALF-49), so the project holding the highest-ranked
 * *open* story leads. A project with no outstanding story has no rank and sorts LAST.
 */
function projectRank(project: Project, stories: CodeStory[]): number {
  const priorities = stories
    .filter((story) => story.project_id === project.id && isBacklogOutstanding(story.factory_state))
    .map((story) => story.priority ?? Number.POSITIVE_INFINITY);
  return priorities.length > 0 ? Math.min(...priorities) : Number.POSITIVE_INFINITY;
}

/**
 * The project list ranked for the sidebar (ALF-49): ordered by each project's best outstanding
 * story's global priority, with `created_at` ascending as a stable tie-break (so no-outstanding
 * projects keep a deterministic order). Mirrors the board's epic ranking one level up, so the
 * sidebar leads with the project carrying the highest-priority open work. Memoized on both slices.
 */
export function useRankedProjects(): Project[] {
  const projects = useProjects();
  const stories = useCodeStories();

  return React.useMemo<Project[]>(
    () =>
      projects.toSorted((a, b) => {
        const rankA = projectRank(a, stories);
        const rankB = projectRank(b, stories);
        // Compare equality first: two no-outstanding projects are both +Infinity, and
        // Infinity - Infinity is NaN (a broken comparator), so fall to the tie-break when equal.
        if (rankA !== rankB) return rankA - rankB;
        return a.created_at.localeCompare(b.created_at);
      }),
    [projects, stories],
  );
}

/**
 * The ids of projects holding outstanding work: at least one OUTSTANDING story (anything but
 * done/abandoned — the same set the Backlog shows by default and `projectRank` reads, so a
 * blocked story still counts, and so does one under an archived epic). The sidebar grays out every
 * project not in this set. A project with no stories at all is not in it either. Memoized on the
 * story slice.
 */
export function useProjectIdsWithOutstandingWork(): ReadonlySet<string> {
  const stories = useCodeStories();

  return React.useMemo(() => {
    const ids = new Set<string>();
    for (const story of stories) {
      if (story.project_id !== null && isBacklogOutstanding(story.factory_state)) {
        ids.add(story.project_id);
      }
    }
    return ids;
  }, [stories]);
}

function useCodeEpics(): Epic[] {
  return useEpicsValue('useCodeEpics');
}

/** Read the epic list (the gate's epic picker filters it by project). Throws outside a CodeProvider. */
export function useEpics(): Epic[] {
  return useCodeEpics();
}

/**
 * The flat list of every code story, in store order. Exported for the global search box, which
 * reads it (alongside `useTasks`) to filter across both modules. Throws outside a CodeProvider.
 */
export function useCodeStories(): CodeStory[] {
  return useStoriesValue('useCodeStories');
}

/**
 * The recorded Claude Code sessions of one story — its ref in its own repo — newest first. Memoized
 * on the session slice and the story's identity columns.
 */
export function useStorySessions(
  story: Pick<CodeStory, 'ref' | 'repo_owner' | 'repo_name'>,
): CodeSessionLink[] {
  const sessions = useSessionsValue('useStorySessions');
  const { ref, repo_owner: repoOwner, repo_name: repoName } = story;
  return React.useMemo(
    () => sessionsForStory(sessions, { ref, repo_owner: repoOwner, repo_name: repoName }),
    [sessions, ref, repoOwner, repoName],
  );
}

/** Every recorded Claude Code session, for a view that looks sessions up across stories. */
export function useCodeSessions(): CodeSessionLink[] {
  return useSessionsValue('useCodeSessions');
}

/**
 * A story's ordering key in the global Backlog rank. `priority` is non-null on the base table but
 * nominally nullable on the view row, so a missing value ranks last.
 */
function priorityRank(story: CodeStory): number {
  return story.priority ?? Number.POSITIVE_INFINITY;
}

/**
 * Compare two stories by global Backlog `priority` ascending (lowest number = highest priority,
 * sorts first). Used to order every lane, the escape bucket, and the Backlog.
 */
function byPriorityAsc(a: CodeStory, b: CodeStory): number {
  return priorityRank(a) - priorityRank(b);
}

/**
 * Compare two stories by `code_updated_at` DESCENDING (most recent first). The row's `updated_at`
 * is bumped when a story transitions into `done`, so this is the "just completed" recency proxy.
 * A missing timestamp sorts last. Used only for the Done lane, whose "latest N" collapse (ALF-81)
 * wants the freshest completions on top rather than the priority order the other lanes use.
 */
function byRecentlyUpdatedDesc(a: CodeStory, b: CodeStory): number {
  return (b.code_updated_at ?? '').localeCompare(a.code_updated_at ?? '');
}

/**
 * The priority that lands a story at the top of `projectId` (ALF-110) WITHOUT displacing any
 * other project's stories that already rank better: the midpoint between the project's current
 * best OUTSTANDING priority and whichever OTHER story sits just above it. Mirrors
 * `top_of_project_priority`'s SQL over the stories this tab holds: with finished ones not loaded
 * the interim number can differ from the server's, but never its order among the loaded rows (an
 * unheld rank can only sit in the same gap, or beyond the same extreme), and the reply then lands
 * the true rank. Only outstanding stories count toward the project's top (ALF-120) — a
 * done/abandoned story keeps its priority but is hidden from the Backlog, so counting it would
 * drag a new story past other projects' visible work up to the global top (the ALF-120 bug). The
 * midpoint anchor still ranges over ALL stories so the inserted priority never collides with a
 * hidden row between. A project with no outstanding story has no project-relative position to
 * preserve, so it falls back to the top of the whole Backlog — one step below every live priority.
 */
function topOfProjectPriority(stories: CodeStory[], projectId: string): number {
  const projectPriorities = stories
    .filter((s) => s.project_id === projectId && isBacklogOutstanding(s.factory_state))
    .map((s) => s.priority ?? 0);
  if (projectPriorities.length === 0) {
    const priorities = stories.map((s) => s.priority ?? 0);
    return (priorities.length === 0 ? 0 : Math.min(...priorities)) - 1;
  }
  const best = Math.min(...projectPriorities);
  const above = stories.map((s) => s.priority ?? 0).filter((p) => p < best);
  return above.length === 0 ? best - 1 : (Math.max(...above) + best) / 2;
}

/**
 * The priority that jumps `itemId` to the top (`toTop`) or bottom of ITS OWN PROJECT (ALF-110),
 * mirroring `move_code_priority_in_project`'s midpoint math over every OTHER story this tab holds
 * (excluding the moved one, like the RPC's `ref <> p_ref`). Unloaded finished stories can make the
 * interim number differ from the server's, never the order among loaded rows. The project extreme is taken over
 * OUTSTANDING stories only (ALF-120) — a hidden done/abandoned story must not define the top/
 * bottom of the project — while the midpoint anchor still ranges over all other stories.
 */
function projectMovePriority(
  stories: CodeStory[],
  itemId: string,
  projectId: string,
  toTop: boolean,
): number {
  const others = stories.filter((s) => s.item_id !== itemId);
  const projectOthers = others
    .filter((s) => s.project_id === projectId && isBacklogOutstanding(s.factory_state))
    .map((s) => s.priority ?? 0);
  const allOthers = others.map((s) => s.priority ?? 0);
  if (projectOthers.length === 0) {
    return toTop
      ? (allOthers.length === 0 ? 0 : Math.min(...allOthers)) - 1
      : (allOthers.length === 0 ? 0 : Math.max(...allOthers)) + 1;
  }
  if (toTop) {
    const extreme = Math.min(...projectOthers);
    const above = allOthers.filter((p) => p < extreme);
    return above.length === 0 ? extreme - 1 : (Math.max(...above) + extreme) / 2;
  }
  const extreme = Math.max(...projectOthers);
  const below = allOthers.filter((p) => p > extreme);
  return below.length === 0 ? extreme + 1 : (Math.min(...below) + extreme) / 2;
}

/** The outstanding factory states the Backlog shows by default — everything but done/abandoned. */
function isBacklogOutstanding(state: CodeFactoryState | null): boolean {
  return !isFinished(state);
}

/** Every story under an epic, across all lanes and the abandoned bucket (for the epic-rank key). */
function epicStories(board: BoardEpic): CodeStory[] {
  return [...board.lanes.flatMap((lane) => lane.stories), ...board.abandonedStories];
}

/**
 * An epic's Backlog rank: the best (lowest) priority across its OUTSTANDING stories (done and
 * abandoned excluded, mirroring the Backlog's own filter — ALF-49), so the epic holding the
 * highest-ranked *open* story leads. An epic with no outstanding story (none, or all done/
 * abandoned) has no rank and sorts LAST.
 */
function epicRank(board: BoardEpic): number {
  const priorities = epicStories(board)
    .filter((story) => isBacklogOutstanding(story.factory_state))
    .map((story) => story.priority ?? Number.POSITIVE_INFINITY);
  return priorities.length > 0 ? Math.min(...priorities) : Number.POSITIVE_INFINITY;
}

/** Order epics by their best story's priority, with `created_at` ascending as a stable tie-break. */
function byEpicRank(a: BoardEpic, b: BoardEpic): number {
  const rankA = epicRank(a);
  const rankB = epicRank(b);
  // Compare equality first: two no-story epics are both +Infinity, and Infinity - Infinity is
  // NaN (a broken comparator), so fall straight to the tie-break when the ranks match.
  if (rankA !== rankB) return rankA - rankB;
  return a.epic.created_at.localeCompare(b.epic.created_at);
}

/**
 * Group one epic's stories into the happy-path swimlanes + the abandoned bucket. Every lane
 * (and the bucket) is sorted by global `priority` so the board reflects the Backlog rank.
 *
 * Lane membership goes through `laneStateFor`, not a bare `factory_state` match, so a blocked
 * story lands in the lane it was blocked from and sorts by priority among its lane-mates.
 */
function buildEpicBoard(epic: Epic, stories: CodeStory[]): BoardEpic {
  const forEpic = stories.filter((story) => story.epic_id === epic.id);
  const lanes = HAPPY_PATH_STATES.map<BoardLane>((state) => ({
    state,
    label: STATE_LABELS[state],
    stories: forEpic
      .filter((story) => laneStateFor(story) === state)
      .toSorted(
        // Done is recency-sorted (latest completion first) to feed its "latest N" collapse (ALF-81);
        // every other lane keeps the global Backlog priority order.
        state === 'done' ? byRecentlyUpdatedDesc : byPriorityAsc,
      ),
  }));
  const abandonedStories = forEpic
    .filter((story) => story.factory_state === 'abandoned')
    .toSorted(byPriorityAsc);
  const blockedCount = forEpic.filter((story) => story.factory_state === 'blocked').length;
  return { epic, lanes, abandonedStories, blockedCount };
}

/**
 * Derive the board for one project: its active epics grouped into swimlanes, plus its
 * archived epics (for the Show-archived toggle). Memoized on the store slices + projectId
 * so it only recomputes when the data or the selected project changes.
 */
export function useProjectBoard(projectId: string): ProjectBoard {
  const projects = useProjects();
  const epics = useCodeEpics();
  const stories = useCodeStories();

  return React.useMemo<ProjectBoard>(() => {
    const project = projects.find((candidate) => candidate.id === projectId);
    const projectEpics = epics.filter((epic) => epic.project_id === projectId);
    // Epics order by their best story's global priority (no-story epics last) so the board falls
    // in line beneath the Backlog's one ranking; within each epic the lanes are priority-sorted.
    const activeEpics = projectEpics
      .filter((epic) => epic.archived_at === null)
      .map((epic) => buildEpicBoard(epic, stories))
      .toSorted(byEpicRank);
    const archivedEpics = projectEpics
      .filter((epic) => epic.archived_at !== null)
      .map((epic) => buildEpicBoard(epic, stories))
      .toSorted(byEpicRank);
    return { project, activeEpics, archivedEpics };
  }, [projects, epics, stories, projectId]);
}

/**
 * The flat, ranked, cross-project Backlog list (ALF-35): every story sorted by global `priority`
 * ascending, filtered to the `statuses` the caller wants visible (ALF-52's "Filter by status"
 * multi-select) and, optionally, to `projectIds` (ALF-156's "Filter by project"). Pass
 * `DEFAULT_BACKLOG_STATUSES` for the outstanding-only default, or any subset of
 * `ALL_FACTORY_STATES`; an empty list yields an empty Backlog. Omit `projectIds` for every
 * project — the Needs-human-action view takes that path, since only the Backlog offers the
 * project control; an empty list, like an empty `statuses`, yields nothing.
 *
 * Keep both selections referentially stable (see `useStatusFilter` / `useProjectFilter`) so the
 * memo only recomputes when a selection actually changes. Memoized on the stories slice + the
 * selections, like `useProjectBoard`.
 */
export function useBacklog({
  statuses,
  projectIds,
}: {
  statuses: readonly CodeFactoryState[];
  projectIds?: readonly string[];
}): CodeStory[] {
  const stories = useCodeStories();

  return React.useMemo<CodeStory[]>(() => {
    const allowed = new Set<CodeFactoryState>(statuses);
    // No selection at all means "every project"; a selection filters by it, and a story with no
    // project can't match one, so it drops out with the rest.
    const allowedProjects = projectIds === undefined ? null : new Set<string>(projectIds);
    const visible = stories.filter(
      (story) =>
        story.factory_state !== null &&
        allowed.has(story.factory_state) &&
        (allowedProjects === null ||
          (story.project_id !== null && allowedProjects.has(story.project_id))),
    );
    return visible.toSorted(byPriorityAsc);
  }, [stories, statuses, projectIds]);
}

/** Which extremes of the Backlog ranking a story already occupies — see {@link useStoryRankFlags}. */
export interface StoryRankFlags {
  /** The story already leads its own project; "move to top of project" would be a no-op. */
  isProjectTop: boolean;
  /** The story already trails its own project. */
  isProjectBottom: boolean;
  /** The story already leads the whole Backlog. */
  isBacklogTop: boolean;
  /** The story already trails the whole Backlog. */
  isBacklogBottom: boolean;
}

/** Every slot occupied — the "nothing to move" answer for a missing or unresolvable story. */
const ALL_SLOTS_HELD: StoryRankFlags = {
  isProjectTop: true,
  isProjectBottom: true,
  isBacklogTop: true,
  isBacklogBottom: true,
};

/**
 * Where `story` already sits in the Backlog ranking, so a control offering the top/bottom jumps
 * can disable the ones that would do nothing (the Backlog rows derive the same flags from the
 * neighbours they render; a detail view has no list to read them off).
 *
 * Ranked against the stories the Backlog shows by DEFAULT — outstanding work only, since a
 * done/abandoned story keeps its priority but is hidden, and counting it would report a slot the
 * user can't see. `story` itself always counts, so a finished story still reads its position
 * among the live work around it. A null priority sorts last, exactly like `byPriorityAsc`.
 */
export function useStoryRankFlags(story: CodeStory | null): StoryRankFlags {
  const stories = useCodeStories();

  return React.useMemo<StoryRankFlags>(() => {
    if (story === null) return ALL_SLOTS_HELD;
    const peers = stories.filter(
      (candidate) =>
        isBacklogOutstanding(candidate.factory_state) ||
        (story.item_id !== null && candidate.item_id === story.item_id),
    );
    const projectPeers = peers.filter((candidate) => candidate.project_id === story.project_id);
    if (peers.length === 0 || projectPeers.length === 0) return ALL_SLOTS_HELD;

    const own = priorityRank(story);
    const all = peers.map((peer) => priorityRank(peer));
    const project = projectPeers.map((peer) => priorityRank(peer));
    return {
      isProjectTop: own <= Math.min(...project),
      isProjectBottom: own >= Math.max(...project),
      isBacklogTop: own <= Math.min(...all),
      isBacklogBottom: own >= Math.max(...all),
    };
  }, [stories, story]);
}

/**
 * Load the finished stories of `scopes` (project ids, or `'all'`) and say where that stands.
 * Naming none asks for nothing and reads as loaded. A scope not yet asked for reads as loading,
 * so a server-rendered screen shows placeholders rather than a false zero.
 */
export function useFinishedStories(scopes: readonly FinishedScope[]): {
  status: LoadState;
  retry: () => void;
} {
  const finished = React.useContext(CodeFinishedContext);
  if (finished === undefined) {
    throw new Error('useFinishedStories must be used within a CodeProvider');
  }
  const { loadFinished } = useCodeActions();
  const key = scopes.join(',');
  const retry = React.useCallback(() => {
    for (const scope of key === '' ? [] : key.split(',')) void loadFinished(scope);
  }, [key, loadFinished]);
  React.useEffect(retry, [retry]);

  const everything = finished.get(ALL_PROJECTS);
  const states = new Set(
    scopes.map((scope) =>
      everything === 'loaded' ? 'loaded' : (finished.get(scope) ?? everything ?? 'loading'),
    ),
  );
  let status: LoadState = 'loaded';
  if (states.has('loading')) status = 'loading';
  else if (states.has('failed')) status = 'failed';
  return { status, retry };
}

export interface SpecLoad {
  status: LoadState;
  /** The snapshot, or null when there is none to show. */
  text: string | null;
  retry: () => void;
}

/** Where a row's spec stands: an older text stays up while (or if) its newer version loads. */
function useSpecEntry(
  id: string | null,
  sha: string | null,
  specPath: string | null,
  retry: () => void,
): SpecLoad {
  const specs = React.useContext(CodeSpecsContext);
  if (specs === undefined) throw new Error('A spec hook must be used within a CodeProvider');
  // No recorded spec: there is no text to wait for, whatever the request (for sessions) does.
  if (specPath === null) return { status: 'loaded', text: null, retry };
  const entry = id === null ? undefined : specs.get(id);
  const data = entry?.data;
  if (data !== undefined && (data.text !== null || data.shas.includes(sha))) {
    return { status: 'loaded', text: data.text, retry };
  }
  return { status: entry?.status ?? 'loading', text: null, retry };
}

/** A ticket's spec, loading it (with its sessions) when the ticket is shown or its spec changes. */
export function useStorySpec(story: CodeStory): SpecLoad {
  const { loadStoryDetail } = useCodeActions();
  const { ref, spec_sha: sha } = story;
  const load = React.useCallback(() => {
    if (ref !== null && ref !== '') void loadStoryDetail(ref);
  }, [ref, loadStoryDetail]);
  React.useEffect(load, [load, sha]);
  return useSpecEntry(story.item_id, sha, story.spec_path, load);
}

/** An epic's spec, loading it when shown or changed. */
export function useEpicSpec(epic: Epic): SpecLoad {
  const { loadEpicSpec } = useCodeActions();
  const { id, spec_sha: sha } = epic;
  const load = React.useCallback(() => {
    void loadEpicSpec(id);
  }, [id, loadEpicSpec]);
  React.useEffect(load, [load, sha]);
  return useSpecEntry(id, sha, epic.spec_path, load);
}

/** Read the code mutation actions (the gate / ProjectNav `+`). Throws outside a CodeProvider. */
export function useCodeActions(): CodeActions {
  return useCodeActionsValue('useCodeActions');
}
