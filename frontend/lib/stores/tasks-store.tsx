'use client';

import type { RealtimePostgresUpdatePayload } from '@supabase/supabase-js';
import * as React from 'react';

import * as api from '@/lib/api-client';
import { ARTICLE_SEND_MAX, RESEARCH_SEND_MAX } from '@/lib/api/schemas';
import {
  isPastDue,
  lateness,
  localISODate,
  normalizeDueTime,
  parseDueDate,
} from '@/lib/date-utils';
import { deploymentGate } from '@/lib/deployment';
import { useHydrated } from '@/lib/hooks/use-hydrated';
import { useNow } from '@/lib/hooks/use-now';
import { rankByPriority } from '@/lib/priority';
import { nextOccurrence, parseRecurrenceRule } from '@/lib/recurrence';
import { chunkedSend } from '@/lib/stores/chunked-send';
import { createContextPair } from '@/lib/stores/create-context-pair';
import { useExpansionActions } from '@/lib/stores/expansion-store';
import { useInstapaperConfigured } from '@/lib/stores/instapaper-config';
import { runOptimisticMutation } from '@/lib/stores/optimistic-mutation';
import { type SimpleAction, simpleReducer } from '@/lib/stores/reducer-actions';
import { useResearchConfigured } from '@/lib/stores/research-config';
import { useToastActions } from '@/lib/stores/toast-store';
import { useWikiConfig } from '@/lib/stores/wiki-store';
import { createClient } from '@/lib/supabase/client';
import { joinWhenAuthenticated } from '@/lib/supabase/realtime';
import { isBareLink } from '@/lib/tasks/article-link';
import { classifierVerdictPatch } from '@/lib/tasks/classification';
import { DispatchRefusedError, dispatchReadiness } from '@/lib/tasks/dispatch';
import { rankDueToday } from '@/lib/tasks/due-today';
import { isDispatched, residentFolderId } from '@/lib/tasks/residency';
import { DEFAULT_TASK_SORT, type TaskSortMode, sortNodesBy } from '@/lib/tasks/task-sort';
import { plannedRoots } from '@/lib/tasks/weekly-plan-tasks';
import type { ItemNode } from '@/lib/tree';
import { buildTree, collectSubtree, makeOptimisticItem, tempId } from '@/lib/tree';
import type { Item, ItemType } from '@/lib/types';

/**
 * The optimistic next occurrence of a recurring task, or `null` when none should spawn
 * (the task isn't a recurring top-level task, has no due date, or its series has ended).
 * Mirrors the server's complete-and-spawn decision using the SAME engine, so the row shown
 * instantly matches the authoritative one the server returns. The spawned row is a copy of the
 * task with a temp id, the computed due date, and `occurrence_index + 1`; the server's
 * reconcile replaces it (and adds the reset subtree on the next full load).
 */
function computeOptimisticSpawn(root: Item): Item | null {
  if (root.parent_id !== null || root.item_type !== 'task') return null;
  if (root.due_date === null) return null;
  const rule = parseRecurrenceRule(root.recurrence);
  if (rule === null) return null;
  const index = root.occurrence_index ?? 1;
  const next = nextOccurrence(rule, root.due_date, index);
  if (next === null) return null;
  return {
    ...root,
    id: tempId(),
    due_date: next,
    occurrence_index: index + 1,
    status: 'active',
    completed_at: null,
    created_at: new Date().toISOString(),
  };
}

/**
 * Tasks store — the central, optimistic source of truth for ALL items.
 *
 * The whole item set is held flat in one provider (mounted once at the layout, like
 * folders) and seeded from `getAllItems()`. Each view derives its own forest by filtering
 * this list (`useScopedTasks`), so there is no per-page fetch or re-seeding. Mutations edit
 * the flat list instantly and reconcile with the server row(s), rolling back on error.
 *
 * State and actions are split into two contexts so components that only mutate don't
 * re-render when the list changes.
 */

interface AddTaskInput {
  text: string; // raw captured text → raw_capture (unchanged)
  // Explicit `| undefined` so callers may pass through an absent folder/parent prop
  // directly under exactOptionalPropertyTypes.
  folderId?: string | null | undefined;
  parentId?: string | null | undefined;
  // Supplied only by the Inbox capture box on a project-prefix match:
  title?: string | undefined; // cleaned title (prefix stripped + first letter capitalized)
  itemType?: ItemType | undefined; // 'code' on a match
  intendedProjectId?: string | null | undefined;
  // Provenance, supplied by a capture made from somewhere else (a Reader post): the link back to
  // what prompted it, and a note naming it so the task's detail panel shows where it came from.
  sourceUrl?: string | undefined;
  notes?: string | undefined;
}

/** The inline-editable scalar fields of a task (title, due date + time, notes, recurrence, priority). */
type TaskFieldPatch = Pick<
  api.UpdateItemInput,
  'title' | 'due_date' | 'due_time' | 'notes' | 'recurrence' | 'priority'
>;

/** The types a Classify control can set: `unclassified` is a starting state, not a target. */
export type ClassifyTarget = Exclude<ItemType, 'unclassified'>;

/** The types dispatch sends somewhere other than a folder or the board, so they carry no labels. */
const LABEL_FREE_TYPES: ReadonlySet<ClassifyTarget> = new Set(['knowledge', 'research', 'article']);

/**
 * The one coherent PATCH a type change is: `item_type` travels with the clears the new type
 * forbids — chosen from the row's CURRENT type, since that decides which fields it may be
 * carrying. A task's due date is task-only and its time and recurrence are anchored to it, so all
 * three go when it becomes code (the time is sent explicitly so the optimistic row is right
 * before the server answers); a code row's two pre-factory hints are code-only, so both go when it
 * becomes a task. An unclassified, knowledge, research or article row can carry neither set (the
 * DB CHECKs), so its flip to task or code is a bare `item_type` patch. Becoming knowledge, research
 * or an article clears every label at once — the four the DB forbids, plus `folder_id`, since the
 * row's folder chip draws for any undispatched row that carries one and none of the three has a
 * folder to go to. `priority` is deliberately never cleared: no constraint forbids it, and a
 * mis-classification corrected straight back keeps the level the owner set.
 */
function classifyPatch(current: ItemType, next: ClassifyTarget): api.UpdateItemInput {
  if (LABEL_FREE_TYPES.has(next)) {
    return {
      item_type: next,
      due_date: null,
      due_time: null,
      recurrence: null,
      intended_project_id: null,
      intended_epic_id: null,
      folder_id: null,
    };
  }
  if (current === 'task' && next === 'code') {
    return { item_type: next, due_date: null, due_time: null, recurrence: null };
  }
  if (current === 'code' && next === 'task') {
    return { item_type: next, intended_project_id: null, intended_epic_id: null };
  }
  return { item_type: next };
}

/**
 * The most knowledge ids one wiki send takes — `sendItemsToWikiSchema`'s bound. A bigger
 * dispatch goes as several sends, one commit each.
 */
const WIKI_SEND_MAX = 50;

/** The item fields a code dispatch hands the factory gate (the code store's own input shape). */
interface CodeDispatchItem {
  id: string;
  title: string;
  notes: string | null;
  source_url: string | null;
}

interface TaskActions {
  /** Optimistically add a task (root or subtask), then reconcile with the saved row. */
  addTask: (input: AddTaskInput) => Promise<void>;
  /** Complete a task and its subtree (status → completed), then reconcile. */
  completeTask: (id: string) => Promise<void>;
  /** Reactivate a completed task (status → active). */
  uncompleteTask: (id: string) => Promise<void>;
  /** Optimistically patch a task's editable fields, rolling back on failure. */
  updateTask: (id: string, patch: TaskFieldPatch) => Promise<void>;
  /**
   * Classify an inbox item — the single coherent write of a type change: `item_type` plus
   * the clears the new type forbids (see {@link classifyPatch}). Its own action — not part
   * of `TaskFieldPatch` — so only the deliberate Classify controls may change the type;
   * reconciles / rolls back exactly like `updateTask`.
   */
  classifyItem: (id: string, itemType: ClassifyTarget) => Promise<void>;
  /** Move a task (and its subtree) to a folder, or to the Inbox when null. */
  moveTask: (id: string, folderId: string | null) => Promise<void>;
  /**
   * Label a row with the folder it WOULD land in, without moving it: cascades `folder_id`
   * across the subtree (a subtree shares one folder bucket) and never touches residency — so
   * it reads as "label this" on an undispatched row and "move this between folders" on a
   * dispatched one, from one rule. Filing (which also stamps residency) stays `moveTask`'s.
   */
  setFolder: (id: string, folderId: string | null) => Promise<void>;
  /**
   * Set or clear a code row's pre-factory project hint. A change clears the epic hint in the
   * SAME patch — an epic belongs to a project, and the DB's coherence trigger would reject the
   * stale pair anyway (the same rule the gate applies when a project pick clears the epic).
   */
  setIntendedProject: (id: string, projectId: string | null) => Promise<void>;
  /** Set or clear a code row's pre-factory epic hint (within its already-set project). */
  setIntendedEpic: (id: string, epicId: string | null) => Promise<void>;
  /**
   * Bulk inbox-triage: classify a set of items, each through its own coherent
   * {@link classifyPatch} (each row's clear-set depends on its own current type). One
   * optimistic patch pass over the set, then the existing per-item route fanned out with
   * `Promise.allSettled` so a failure on one item doesn't abort the rest — saved items stay
   * applied, failed items roll back individually, and a toast reports the count that failed.
   * Resolves with the ids that FAILED (empty = full success), so the caller can keep just
   * those selected for a retry.
   */
  bulkClassify: (ids: string[], itemType: ClassifyTarget) => Promise<string[]>;
  /**
   * Dispatch: send each READY selected item to its own destination in one press — a task (and
   * its whole subtree) to its folder via the residency PATCH, a code item into the factory via
   * `sendToCode` (the code store's `convertTaskToCode`, passed in because the RPC's optimistic
   * board card lives in that store), every knowledge item to the wiki in ONE request (one
   * commit, one folder per item), and every research item to the Reader's research route in
   * requests of at most `RESEARCH_SEND_MAX` (each becomes a queued Reader post and fires the
   * research Routine), and every article's link to Instapaper for the Reader in requests of at
   * most `ARTICLE_SEND_MAX` (the one destination that can refuse some of a request's items). Unready items — judged by `dispatchReadiness` — are
   * filtered out BEFORE anything runs: never sent, never "failures". Gated rows are dropped
   * from this store on success. Resolves with the ids that should STAY SELECTED (unready ∪
   * failed), so the bar keeps exactly the unfinished work in front of the owner.
   */
  dispatchItems: (
    ids: string[],
    sendToCode: (item: CodeDispatchItem, projectId: string, epicId: string) => Promise<unknown>,
  ) => Promise<string[]>;
  /**
   * Bulk move: file a set of tasks (each cascading its subtree) into a folder, or back to the
   * Inbox when null. Each selected root is moved atomically (its whole subtree succeeds or
   * rolls back together), and roots are settled independently so a partial failure leaves the
   * rest filed. Resolves with the root ids that FAILED (empty = full success).
   */
  bulkMove: (ids: string[], folderId: string | null) => Promise<string[]>;
  /**
   * Re-parent a task. With a `newParentId`, nest it under that task and have its whole
   * subtree adopt the new parent's folder (a subtree shares one folder bucket). With
   * `null`, promote it to a top-level task (clear `parent_id`, keep its current folder).
   * No-ops on any move that would create a cycle (onto itself or one of its descendants).
   */
  reparentTask: (id: string, newParentId: string | null) => Promise<void>;
  /**
   * Reorder a subtask within its parent, or move it into another parent's slot (ALF-117).
   * `sortOrder` is the fractional rank of the target gap (the midpoint of its neighbours). When
   * `parentId` differs from the row's current parent it ALSO re-parents — adopting the new parent's
   * folder and cascading `folder_id` to the subtree, reusing reparentTask's cycle guard + folder
   * cascade. A same-parent reorder is a pure `sort_order` patch with no descendant writes. Rolls
   * the row(s) back and toasts on failure, like every other optimistic mutation.
   */
  reorderSubtask: (id: string, args: { parentId: string; sortOrder: number }) => Promise<void>;
  /** Delete a task and its subtree (the DB cascades the children). */
  deleteTask: (id: string) => Promise<void>;
  /**
   * Drop an item from the store WITHOUT a server delete — for when a server-side action
   * has already moved it out of the tasks domain. The gate admits an item to the
   * factory via `enter_code_module`, which creates a `code_items` sidecar; the item then
   * falls out of the `task_items` view, so it must leave this store too. A pure client-side
   * `remove` (no API call): the row already changed server-side, so there's nothing to
   * reconcile and nothing to roll back.
   */
  removeGatedItem: (id: string) => void;
  /**
   * Reflect a completed epic conversion (ALF-129): the converted children have left
   * `task_items` (they now have sidecars) and the parent — an epic-shaped code row, the only
   * shape that can be converted — has been deleted by the RPC, so the whole group leaves this
   * store. Like `removeGatedItem`, a pure client-side reconciliation: the rows already changed
   * server-side, so there is no API call, nothing to reconcile and nothing to roll back.
   */
  settleEpicConversion: (input: { parentId: string; childIds: string[] }) => void;
  /**
   * Refetch every item from the server and (a) reconcile the CLASSIFIER VERDICT fields onto the
   * rows already held, keyed by id — the same patch {@link classifierVerdictPatch} applies from
   * the live `items` UPDATE stream, run here as a fallback — and (b) insert any row the fetch
   * returns that this store has never held. Fired on navigation within the Tasks module
   * (ALF-246) so both a verdict a stale or dropped realtime connection missed AND an item a
   * second writer created (Comms' "Make Inbox item" action, a Siri capture via `POST
   * /api/items`) reconcile the moment the owner lands on a Tasks view — unlike Comms/Reader,
   * this module has no tab-return trigger of its own, so navigation is the only fallback it
   * gets. A failed fetch is swallowed, leaving the current data as-is.
   *
   * The fetch reads `task_items` (`api.listItems({ status: 'all' })`, which GET /api/items now
   * always serves — see `getItems` in `lib/data/items`), not the raw `items` table: `task_items`
   * already excludes any item gated into the Software Factory, so the insert path can never
   * resurrect one into the Inbox — a gated item was already removed from this store
   * (`removeGatedItem`/`settleEpicConversion`) when it left, and naively inserting every unheld
   * row the raw table returns would put it right back.
   *
   * The existing patch is applied only to rows already present in the store (the race rule),
   * mirroring the code store's `refreshStatuses` (ALF-69), and is race-safe against a concurrent
   * local edit: the held rows are snapshotted BEFORE the fetch goes out, and a fetched row's
   * patch only applies if its snapshot is still reference-equal to the row this store holds when
   * the fetch resolves. Anything that touched the row while the fetch was in flight — an
   * optimistic edit, that edit's rollback, or a realtime verdict — replaces it with a new
   * object, so this fetch's now-stale answer is skipped for that row rather than overwriting
   * whatever landed after it started.
   *
   * The insert is guarded differently, and more durably: NOT by the two fetch-scoped snapshots
   * above, but by `everHeldIdsRef` — a ref that accumulates every id this store has EVER held
   * since mount and never removes one (synced by its own effect, alongside `tasksRef`). An id
   * already in that set is never inserted, no matter when or how it left the store — a row this
   * tab deleted or gated away, at any point (not just while this fetch happened to be in
   * flight), cannot come back from a stale fetch. `heldAtStart`/`currentById` catch only a
   * removal that happens WHILE a particular fetch is in flight; a row gone before the fetch even
   * started is absent from both, so that pair alone would let this fetch's stale copy of it
   * insert right back — the bug `everHeldIdsRef` closes. It also still catches the narrower,
   * mid-flight case: a row that arrives by some OTHER means while the fetch is out (e.g. this
   * tab's own `addTask` reconciling its optimistic row to that exact server id) is added to
   * `everHeldIdsRef` the moment it lands, before this fetch's insert check runs.
   */
  refreshVerdicts: () => Promise<void>;
}

type TaskAction = SimpleAction<Item>;

/** Pure reducer over the flat item list — the generic five-move store reducer. */
export function tasksReducer(state: Item[], action: TaskAction): Item[] {
  return simpleReducer(state, action, 'task action');
}

/** One unit of a bulk operation: a selected root, the rows to restore if it fails, and its request. */
interface BulkUnit {
  /** The selected root id — reported back when this unit fails (for retry). */
  id: string;
  /** The rows to re-apply if the request rejects (the root, or its whole subtree). */
  snapshot: Item[];
  /** The API work for this unit; resolves to the server rows to reconcile. */
  request: () => Promise<Item[]>;
}

/**
 * Fan a bulk operation's per-unit requests out with `Promise.allSettled`, then in one upsert
 * apply the server rows for units that succeeded and re-apply the captured snapshot for units
 * that failed (a per-unit rollback). Toasts the count that failed and returns the failed ids; when
 * every failure was a refusal for the same reason, the toast gives that reason too.
 * The optimistic patch is the caller's — this owns only the settle/reconcile step.
 */
async function applyBulkSettled(
  dispatch: React.Dispatch<TaskAction>,
  showToast: (message: string) => void,
  units: BulkUnit[],
  failureMessage: (failed: number, total: number) => string,
): Promise<string[]> {
  const results = await Promise.allSettled(units.map((unit) => unit.request()));
  const reconciled: Item[] = [];
  const failedIds: string[] = [];
  const reasons = new Set<string | undefined>();
  for (const [index, result] of results.entries()) {
    const unit = units[index];
    if (unit === undefined) continue;
    if (result.status === 'fulfilled') {
      reconciled.push(...result.value);
    } else {
      failedIds.push(unit.id);
      const cause: unknown = result.reason;
      reasons.add(cause instanceof DispatchRefusedError ? cause.reason : undefined);
      reconciled.push(...unit.snapshot);
    }
  }
  if (reconciled.length > 0) dispatch({ type: 'upsert', items: reconciled });
  if (failedIds.length > 0) {
    const message = failureMessage(failedIds.length, units.length);
    const [reason] = reasons;
    showToast(reasons.size === 1 && reason !== undefined ? `${message} — ${reason}` : message);
  }
  return failedIds;
}

/** The folder cascade for nesting a dragged row (and its subtree) under a new parent. */
interface FolderCascade {
  /** The folder bucket the subtree adopts (the new parent's `folder_id`). */
  newFolderId: string | null;
  /** The residency the subtree adopts (the new parent's `dispatched_at`). */
  newDispatchedAt: string | null;
  /** Whether the new parent has been dispatched — the intent the API takes. */
  newDispatched: boolean;
  /** Whether folder or residency actually changed — an unchanged move writes no descendant rows. */
  cascades: boolean;
  /** The dragged row's descendant ids (excludes the row itself) — the rows to re-file. */
  descendantIds: string[];
}

/**
 * Compute the folder cascade for nesting `dragged` (with its subtree `affected`) under
 * `newParent`. A subtree shares one folder bucket AND one residency, so a move that changes
 * either drags the whole subtree along; a move that changes neither is a pure parent/order change
 * with no descendant writes. Shared by `reparentTask` and `reorderSubtask` so the cascade logic
 * lives in one place.
 *
 * Residency has to be part of the test, not just the payload: dragging an Inbox subtask under a
 * filed task changes which view its subtree renders in even when `folder_id` happens to match,
 * and a subtree split across two views loses the orphaned half (each view filters flat, then
 * builds its tree).
 */
function folderCascade(dragged: Item, affected: Item[], newParent: Item): FolderCascade {
  const newFolderId = newParent.folder_id;
  return {
    newFolderId,
    newDispatchedAt: newParent.dispatched_at,
    newDispatched: isDispatched(newParent),
    cascades:
      dragged.folder_id !== newFolderId || isDispatched(dragged) !== isDispatched(newParent),
    descendantIds: affected.filter((item) => item.id !== dragged.id).map((item) => item.id),
  };
}

const { StateContext, ActionsContext, useStateValue, useActions } = createContextPair<
  Item[],
  TaskActions
>('a TasksProvider');

export function TasksProvider({
  initialTasks,
  children,
}: {
  initialTasks: Item[];
  children: React.ReactNode;
}) {
  const [tasks, dispatch] = React.useReducer(tasksReducer, initialTasks);

  // Latest list, readable inside the stable action closures so they can capture the
  // pre-mutation rows for rollback without going stale. Synced via an effect (not a
  // render-body write, which react-hooks/refs forbids); actions fire from user events
  // after commit, so the ref is current by the time they run.
  const tasksRef = React.useRef(tasks);
  React.useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  // Every id this store has EVER held since mount, accumulated and never removed (`refreshVerdicts`'s
  // insert guard — ALF-246). A ref, not derived from `tasks`, because it must survive PAST a row's
  // removal: once an id has been seen here, a stale background fetch may never insert it again, even
  // long after this tab deleted or gated the row away. Synced by its own effect, same pattern as
  // `tasksRef` above (and same reason: the closures below read it without going stale).
  const everHeldIdsRef = React.useRef(new Set<string>());
  React.useEffect(() => {
    for (const item of tasks) everHeldIdsRef.current.add(item.id);
  }, [tasks]);

  // A failed write rolls its optimistic change back silently; surface that to the user as a
  // toast (ALF-33). The action closures are memoized stable (`[]` below), so capture the
  // toast action through a ref synced by an effect — the same pattern as `tasksRef` above —
  // instead of adding it to the dep array. ToastProvider is mounted ABOVE this store (in the
  // shell layout), so `useToastActions()` resolves here.
  const { showToast } = useToastActions();
  const showToastRef = React.useRef(showToast);
  React.useEffect(() => {
    showToastRef.current = showToast;
  }, [showToast]);

  // Whether this instance can write to the wiki — the one piece of readiness a knowledge row
  // can't read off itself. WikiProvider is mounted ABOVE this store (in the shell layout), and
  // the flag is captured through an effect-synced ref for the same reason `showToast` is.
  const { writable: wikiWritable } = useWikiConfig();
  const wikiWritableRef = React.useRef(wikiWritable);
  React.useEffect(() => {
    wikiWritableRef.current = wikiWritable;
  }, [wikiWritable]);

  // Likewise whether the research Routine can be fired — the readiness a research row can't read
  // off itself. ResearchConfigProvider sits above this store beside WikiProvider, so the flag is
  // captured through an effect-synced ref the same way.
  const researchConfigured = useResearchConfigured();
  const researchConfiguredRef = React.useRef(researchConfigured);
  React.useEffect(() => {
    researchConfiguredRef.current = researchConfigured;
  }, [researchConfigured]);

  // And whether this instance can save to Instapaper — an article row's readiness, and whether a
  // capture that is just a link becomes one. Captured the same way.
  const instapaperConfigured = useInstapaperConfigured();
  const instapaperConfiguredRef = React.useRef(instapaperConfigured);
  React.useEffect(() => {
    instapaperConfiguredRef.current = instapaperConfigured;
  }, [instapaperConfigured]);

  // A create reconciles by swapping the optimistic temp id for the server's, which orphans any
  // UI state still keyed by the old id — a detail panel opened on the row while it saved simply
  // closed when the write landed (ALF-199). So the row's open disclosures are carried across the
  // swap. ExpansionProvider is mounted ABOVE this store (the same lift ToastProvider takes), and
  // its action is captured through an effect-synced ref for the same reason `showToast` is.
  const { remapId } = useExpansionActions();
  const remapExpansionRef = React.useRef(remapId);
  React.useEffect(() => {
    remapExpansionRef.current = remapId;
  }, [remapId]);

  // Live classifier verdicts (ALF-196). The sweep Worker fills an untouched capture's labels a
  // minute or two after it lands — a second, non-browser writer this store never hears from, so
  // seed-once left the row you were looking at blank until the next reload. Subscribing to the
  // base `items` table (0031 publishes it) turns that into a push, the same way the code board
  // hears its swimlane moves.
  //
  // The stream carries every write to the table, so `classifierVerdictPatch` — not this callback —
  // holds the rule for which of them may touch the store, and reads the store's own copy of the
  // row to apply it. The reducer's `patch` skips ids it no longer holds, so a verdict for a row
  // that left the store between the guard and the dispatch is harmlessly dropped.
  React.useEffect(() => {
    const supabase = createClient();
    const landUpdate = (payload: RealtimePostgresUpdatePayload<Item>) => {
      const row = payload.new;
      const patch = classifierVerdictPatch(
        tasksRef.current.find((task) => task.id === row.id),
        row,
      );
      if (patch === null) return;
      dispatch({ type: 'patch', ids: [row.id], patch });
    };
    const handleUpdate = (payload: RealtimePostgresUpdatePayload<Item>) => {
      deploymentGate.land(() => {
        landUpdate(payload);
      });
    };

    const channel = supabase
      .channel('items')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'items' }, handleUpdate);
    const cancelJoin = joinWhenAuthenticated(supabase.realtime, () => {
      channel.subscribe();
    });

    return () => {
      cancelJoin();
      void supabase.removeChannel(channel);
    };
  }, []);

  const actions = React.useMemo<TaskActions>(
    () => ({
      async addTask(input) {
        const folderId = input.folderId ?? undefined;
        const parentId = input.parentId ?? undefined;
        // A child inherits its parent's family (ALF-129): a child under a code row is a code
        // story-to-be; a child under anything else stays a task, as before.
        const parent =
          parentId === undefined
            ? undefined
            : tasksRef.current.find((item) => item.id === parentId);
        const title = input.title ?? input.text;
        // A capture that is one link and nothing else is something to read — but only where an
        // article can be sent on, or the row could never leave the Inbox.
        const rootType: ItemType =
          folderId === undefined
            ? instapaperConfiguredRef.current && isBareLink(title)
              ? 'article'
              : 'unclassified'
            : 'task';
        const createInput: api.CreateItemInput = {
          text: input.text,
          raw_capture: input.text,
          title,
          // A parentless capture made INSIDE a folder is filing, and filing classifies: folders
          // hold tasks, so it is created as one rather than as an unclassified row (which would
          // render in the folder with no completion checkbox). Same rule `moveTask` applies when
          // an unclassified item is filed. An explicit `itemType` (a `<project>:` prefix match)
          // still wins, and a subtask's inherited family is decided first.
          item_type:
            parentId === undefined
              ? (input.itemType ?? rootType)
              : parent?.item_type === 'code'
                ? 'code'
                : 'task',
          ...(folderId !== undefined && { folder_id: folderId }),
          ...(parentId !== undefined && { parent_id: parentId }),
          // A project hint only rides on a top-level (parentless) capture — a subtask is a task,
          // which may never carry one (the DB CHECK is code-only).
          ...(input.intendedProjectId != null &&
            parentId === undefined && { intended_project_id: input.intendedProjectId }),
          ...(input.sourceUrl !== undefined && { source_url: input.sourceUrl }),
          ...(input.notes !== undefined && { notes: input.notes }),
        };
        // Append at the bottom of the parent's current children (ALF-117): one past the largest
        // sibling sort_order — or the largest across all rows when the group is empty, so it still
        // lands last. The server's real (sequence) value replaces this on reconcile.
        const siblingParentId = createInput.parent_id ?? null;
        const siblings = tasksRef.current.filter((item) => item.parent_id === siblingParentId);
        const pool = siblings.length > 0 ? siblings : tasksRef.current;
        const sortOrder =
          pool.length > 0 ? Math.max(...pool.map((item) => item.sort_order)) + 1 : 1;
        // Predict the residency the DB trigger will assign — inherit the parent's, else a folder
        // means dispatched — or the new row flashes into the wrong view before reconciling.
        const dispatchedAt =
          parent === undefined
            ? folderId == null
              ? null
              : new Date().toISOString()
            : parent.dispatched_at;
        const optimistic = makeOptimisticItem(createInput, sortOrder, dispatchedAt);
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'insert', item: optimistic });
          },
          apiCall: () => api.createItem(createInput),
          reconcile: (saved) => {
            dispatch({ type: 'replace', id: optimistic.id, item: saved });
            // The row keeps whatever it had open across its change of id (ALF-199).
            remapExpansionRef.current(optimistic.id, saved.id);
          },
          rollback: () => {
            dispatch({ type: 'remove', ids: [optimistic.id] });
          },
          onError: () => {
            showToastRef.current("Couldn't add task");
          },
        });
      },
      async completeTask(id) {
        const affected = collectSubtree(tasksRef.current, id);
        if (affected.length === 0) return;
        const ids = affected.map((item) => item.id);
        const root = affected.find((item) => item.id === id);
        const spawn = root === undefined ? null : computeOptimisticSpawn(root);
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({
              type: 'patch',
              ids,
              patch: { status: 'completed', completed_at: new Date().toISOString() },
            });
            // Show the next occurrence immediately for a recurring task.
            if (spawn !== null) dispatch({ type: 'insert', item: spawn });
          },
          apiCall: () => api.completeTask(id),
          reconcile: (result) => {
            dispatch({ type: 'upsert', items: result.completed });
            if (result.spawned !== null) {
              // Swap the optimistic occurrence for the authoritative server row (or insert it
              // if we didn't predict one).
              if (spawn === null) {
                dispatch({ type: 'upsert', items: [result.spawned] });
              } else {
                dispatch({ type: 'replace', id: spawn.id, item: result.spawned });
              }
            } else if (spawn !== null) {
              // We predicted a spawn but the server didn't make one — drop the optimistic row.
              dispatch({ type: 'remove', ids: [spawn.id] });
            }
          },
          rollback: () => {
            dispatch({ type: 'upsert', items: affected });
            if (spawn !== null) dispatch({ type: 'remove', ids: [spawn.id] });
          },
          onError: () => {
            showToastRef.current("Couldn't complete task");
          },
        });
      },
      async uncompleteTask(id) {
        // Reactivate this task AND its contiguous chain of completed ancestors: a completed
        // parent can't have an active child (the inverse of cascade completion). Walk up
        // while each ancestor is completed, stopping at the first active ancestor (or root).
        const byId = new Map(tasksRef.current.map((item) => [item.id, item] as const));
        const affected: Item[] = [];
        let current = byId.get(id);
        while (current?.status === 'completed') {
          affected.push(current);
          current = current.parent_id === null ? undefined : byId.get(current.parent_id);
        }
        if (affected.length === 0) return;
        const ids = affected.map((item) => item.id);
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patch', ids, patch: { status: 'active', completed_at: null } });
          },
          apiCall: () =>
            Promise.all(ids.map((itemId) => api.updateItem(itemId, { status: 'active' }))),
          reconcile: (rows) => {
            dispatch({ type: 'upsert', items: rows });
          },
          rollback: () => {
            dispatch({ type: 'upsert', items: affected });
          },
          onError: () => {
            showToastRef.current("Couldn't reopen task");
          },
        });
      },
      async updateTask(id, patch) {
        const previous = tasksRef.current.find((item) => item.id === id);
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patch', ids: [id], patch });
          },
          apiCall: () => api.updateItem(id, patch),
          reconcile: (saved) => {
            dispatch({ type: 'upsert', items: [saved] });
          },
          rollback: () => {
            if (previous) dispatch({ type: 'upsert', items: [previous] });
          },
          onError: () => {
            showToastRef.current("Couldn't save changes");
          },
        });
      },
      async classifyItem(id, itemType) {
        const previous = tasksRef.current.find((item) => item.id === id);
        const patch = classifyPatch(previous?.item_type ?? 'unclassified', itemType);
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patch', ids: [id], patch });
          },
          apiCall: () => api.updateItem(id, patch),
          reconcile: (saved) => {
            dispatch({ type: 'upsert', items: [saved] });
          },
          rollback: () => {
            if (previous) dispatch({ type: 'upsert', items: [previous] });
          },
          onError: () => {
            showToastRef.current("Couldn't update item");
          },
        });
      },
      async moveTask(id, folderId) {
        const affected = collectSubtree(tasksRef.current, id);
        // Stryker disable next-line ConditionalExpression: AT_CEILING — empty subtree → ids=[], so Promise.all maps over [] (zero API calls) and the dispatches are no-ops; identical to the early return. (completeTask/deleteTask call the API unconditionally, so their guards stay killable.)
        if (affected.length === 0) return;
        const ids = affected.map((item) => item.id);
        // Filing into a folder classifies any still-unclassified item as a task — folders hold
        // tasks, so a bare folder move would otherwise strand an inbox item in a folder while it
        // stays unclassified (ALF-72). An unclassified item is always a leaf, so this only ever
        // flips the moved root; moving to the Inbox (folderId null) classifies nothing.
        const classifyIds =
          folderId === null
            ? new Set<string>()
            : new Set(
                affected.filter((item) => item.item_type === 'unclassified').map((item) => item.id),
              );
        // Filing IS the dispatch, and moving back to the Inbox undoes it — location and residency
        // travel together, on every row of the subtree, in one coherent write per row.
        const dispatched = folderId !== null;
        const dispatchedAt = dispatched ? new Date().toISOString() : null;
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({
              type: 'patch',
              ids,
              patch: { folder_id: folderId, dispatched_at: dispatchedAt },
            });
            if (classifyIds.size > 0) {
              dispatch({ type: 'patch', ids: [...classifyIds], patch: { item_type: 'task' } });
            }
          },
          apiCall: () =>
            Promise.all(
              ids.map((itemId) =>
                folderId === null
                  ? api.moveToInbox(itemId)
                  : api.updateItem(
                      itemId,
                      classifyIds.has(itemId)
                        ? { folder_id: folderId, item_type: 'task', dispatched: true }
                        : { folder_id: folderId, dispatched: true },
                    ),
              ),
            ),
          reconcile: (rows) => {
            dispatch({ type: 'upsert', items: rows });
          },
          rollback: () => {
            dispatch({ type: 'upsert', items: affected });
          },
          onError: () => {
            showToastRef.current("Couldn't move task");
          },
        });
      },
      async setFolder(id, folderId) {
        const affected = collectSubtree(tasksRef.current, id);
        if (affected.length === 0) return;
        const ids = affected.map((item) => item.id);
        // folder_id alone — residency is deliberately untouched, which is what makes this
        // "label it" on an Inbox row instead of "file it" (that write is moveTask's).
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patch', ids, patch: { folder_id: folderId } });
          },
          apiCall: () =>
            Promise.all(ids.map((itemId) => api.updateItem(itemId, { folder_id: folderId }))),
          reconcile: (rows) => {
            dispatch({ type: 'upsert', items: rows });
          },
          rollback: () => {
            dispatch({ type: 'upsert', items: affected });
          },
          onError: () => {
            showToastRef.current("Couldn't save changes");
          },
        });
      },
      async setIntendedProject(id, projectId) {
        const previous = tasksRef.current.find((item) => item.id === id);
        // One PATCH: the epic hint clears whenever the project changes, so the row can never
        // hold an epic from the wrong project (the DB trigger enforces the same rule).
        const patch = { intended_project_id: projectId, intended_epic_id: null };
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patch', ids: [id], patch });
          },
          apiCall: () => api.updateItem(id, patch),
          reconcile: (saved) => {
            dispatch({ type: 'upsert', items: [saved] });
          },
          rollback: () => {
            if (previous) dispatch({ type: 'upsert', items: [previous] });
          },
          onError: () => {
            showToastRef.current("Couldn't save changes");
          },
        });
      },
      async setIntendedEpic(id, epicId) {
        const previous = tasksRef.current.find((item) => item.id === id);
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'patch', ids: [id], patch: { intended_epic_id: epicId } });
          },
          apiCall: () => api.updateItem(id, { intended_epic_id: epicId }),
          reconcile: (saved) => {
            dispatch({ type: 'upsert', items: [saved] });
          },
          rollback: () => {
            if (previous) dispatch({ type: 'upsert', items: [previous] });
          },
          onError: () => {
            showToastRef.current("Couldn't save changes");
          },
        });
      },
      async bulkClassify(ids, itemType) {
        const current = tasksRef.current;
        const byId = new Map(current.map((row) => [row.id, row] as const));
        // A type change is gated to childless roots, so each selected id is its own unit — no
        // subtree to gather. Each row's coherent clear-set depends on its own current type, so
        // the patch is per-row rather than one shared object.
        const units: BulkUnit[] = ids.flatMap((id) => {
          const previous = byId.get(id);
          if (previous === undefined) return [];
          const patch = classifyPatch(previous.item_type, itemType);
          return [
            {
              id,
              snapshot: [previous],
              request: () => api.updateItem(id, patch).then((row) => [row]),
            },
          ];
        });
        if (units.length === 0) return [];
        // One optimistic pass over the set (per-row patches), then settle + per-unit
        // reconcile/rollback.
        for (const unit of units) {
          const previous = byId.get(unit.id);
          if (previous === undefined) continue;
          dispatch({
            type: 'patch',
            ids: [unit.id],
            patch: classifyPatch(previous.item_type, itemType),
          });
        }
        return applyBulkSettled(
          dispatch,
          showToastRef.current,
          units,
          (failed, total) => `${String(failed)} of ${String(total)} couldn't be classified`,
        );
      },
      async bulkMove(ids, folderId) {
        const current = tasksRef.current;
        // Each selected root carries its subtree: file the whole subtree together, and roll
        // the whole subtree back if any of its rows fails (matching single-item moveTask).
        const units: BulkUnit[] = ids.flatMap((id) => {
          const subtree = collectSubtree(current, id);
          if (subtree.length === 0) return [];
          return [
            {
              id,
              snapshot: subtree,
              request: () =>
                Promise.all(
                  subtree.map((row) =>
                    folderId === null
                      ? api.moveToInbox(row.id)
                      : api.updateItem(row.id, { folder_id: folderId, dispatched: true }),
                  ),
                ),
            },
          ];
        });
        if (units.length === 0) return [];
        const affectedIds = units.flatMap((unit) => unit.snapshot.map((row) => row.id));
        // Residency rides along with the folder, exactly as in the single-item move.
        dispatch({
          type: 'patch',
          ids: affectedIds,
          patch: {
            folder_id: folderId,
            dispatched_at: folderId === null ? null : new Date().toISOString(),
          },
        });
        return applyBulkSettled(
          dispatch,
          showToastRef.current,
          units,
          (failed, total) => `${String(failed)} of ${String(total)} couldn't be filed`,
        );
      },
      async dispatchItems(ids, sendToCode) {
        const current = tasksRef.current;
        const unreadyIds: string[] = [];
        const units: BulkUnit[] = [];
        const codeIds: string[] = [];
        const taskSubtreeIds: string[] = [];
        const context = {
          wikiWritable: wikiWritableRef.current,
          researchConfigured: researchConfiguredRef.current,
          instapaperConfigured: instapaperConfiguredRef.current,
        };
        // The knowledge ids in this dispatch travel together — one request, one commit, one
        // kickoff batch on the wiki's side, not N — in chunks of at most WIKI_SEND_MAX, the
        // route's bound; the research ids likewise in chunks of RESEARCH_SEND_MAX. Each id is
        // still its own unit, but the units of a chunk share its one send, so they succeed or fail
        // together and a failure rolls every one of them back. Articles go in chunks of
        // ARTICLE_SEND_MAX, and their answer names the ones Instapaper refused, so each settles
        // on its own.
        const wikiSend = chunkedSend(WIKI_SEND_MAX, (chunk) => api.sendItemsToWiki({ ids: chunk }));
        const researchSend = chunkedSend(RESEARCH_SEND_MAX, (chunk) =>
          api.sendItemsToResearch({ ids: chunk }),
        );
        const articleSend = chunkedSend(ARTICLE_SEND_MAX, (chunk) =>
          api.sendArticles({ ids: chunk }),
        );
        for (const id of ids) {
          const item = current.find((row) => row.id === id);
          if (item === undefined) continue;
          const hasChildren = current.some((row) => row.parent_id === id);
          if (!dispatchReadiness(item, hasChildren, context).ready) {
            // Filtered out BEFORE the mutation runs: not sent, not a failure — it stays
            // selected with the readiness line still naming what it's missing.
            unreadyIds.push(id);
            continue;
          }
          switch (item.item_type) {
            case 'task': {
              // A decomposed task dispatches with its whole subtree, exactly as bulk Move to
              // folder cascades — every row gets the residency stamp in its own coherent PATCH.
              const subtree = collectSubtree(current, id);
              taskSubtreeIds.push(...subtree.map((row) => row.id));
              units.push({
                id,
                snapshot: subtree,
                request: () =>
                  Promise.all(subtree.map((row) => api.updateItem(row.id, { dispatched: true }))),
              });

              break;
            }
            case 'knowledge': {
              // A ready knowledge row is a childless root, so the row is the whole snapshot. It
              // leaves this store the way a gated code row does (the RPC deletes it server-side).
              units.push({ id, snapshot: [item], request: wikiSend.add(id) });

              break;
            }
            case 'research': {
              // A ready research row is a childless root too, and the dispatch RPC consumes it into
              // a Reader post the same way, so it leaves this store like a knowledge row. The
              // request settles when the send does: a fire the Routine refused still answers 200
              // with a failed post, which is a success here — the question has left the Inbox and
              // the Reader says what became of it.
              units.push({ id, snapshot: [item], request: researchSend.add(id) });

              break;
            }
            case 'article': {
              // A ready article is a childless root, deleted server-side once Instapaper has its
              // link. A refused one is still there, so its unit fails with the reason and the row
              // comes back while the rest of the request stays gone.
              units.push({
                id,
                snapshot: [item],
                request: articleSend.add(id, ({ unsent }) => {
                  const refusal = unsent.find((row) => row.id === id);
                  if (refusal !== undefined) throw new DispatchRefusedError(refusal.reason);
                }),
              });

              break;
            }
            default: {
              // A ready code item has both hints — the gate has nothing left to ask, so the
              // existing RPC runs straight off the row. Its optimistic board card lives in the
              // code store; here the row leaves the Inbox on the same beat as every dispatched
              // task (it has left task_items server-side anyway), so a mixed selection goes as
              // one rather than the code rows lingering until the RPC answers (ALF-182).
              const { intended_project_id: projectId, intended_epic_id: epicId } = item;
              if (projectId === null || epicId === null) continue;
              codeIds.push(id);
              units.push({
                id,
                // The row itself is the optimistic change, so it is also the rollback: a failed
                // gate call restores it exactly as a failed task PATCH restores its subtree. A
                // ready code row has no children (readiness rejects an epic-shaped one), so the
                // single row is the whole snapshot.
                snapshot: [item],
                request: async () => {
                  await sendToCode(
                    {
                      id: item.id,
                      title: item.title,
                      notes: item.notes,
                      source_url: item.source_url,
                    },
                    projectId,
                    epicId,
                  );
                  return [];
                },
              });
            }
          }
        }
        if (units.length === 0) return unreadyIds;
        // Optimistic residency stamp on every task subtree; the server rows reconcile it.
        if (taskSubtreeIds.length > 0) {
          dispatch({
            type: 'patch',
            ids: taskSubtreeIds,
            patch: { dispatched_at: new Date().toISOString() },
          });
        }
        // A gated code row leaves task_items outright, and a knowledge, research or article row is
        // deleted once its destination has it, so the optimistic form of all four is a removal —
        // dispatched in the same commit as the stamp above, so every dispatched row leaves the
        // Inbox together. `applyBulkSettled` upserts each failed unit's snapshot, putting a row
        // whose call failed straight back.
        const removedIds = [...codeIds, ...wikiSend.ids, ...researchSend.ids, ...articleSend.ids];
        if (removedIds.length > 0) dispatch({ type: 'remove', ids: removedIds });
        const failedIds = await applyBulkSettled(
          dispatch,
          showToastRef.current,
          units,
          (failed, total) => `${String(failed)} of ${String(total)} couldn't be dispatched`,
        );
        return [...unreadyIds, ...failedIds];
      },
      async reparentTask(id, newParentId) {
        const current = tasksRef.current;
        const dragged = current.find((item) => item.id === id);
        if (dragged === undefined) return;
        const affected = collectSubtree(current, id);
        // A task can't become its own parent, nor a child of one of its own descendants —
        // either makes a cycle that buildTree drops, so the subtree silently vanishes (and
        // the bad parent_id persists). `affected` is the dragged item PLUS its descendants,
        // so one membership check rejects both self and descendant targets. Guarding here,
        // at the source of truth, keeps any caller (a stale drag target, a future feature)
        // from corrupting the tree regardless of UI-level checks.
        if (newParentId !== null && affected.some((item) => item.id === newParentId)) return;

        // Promote to a top-level task: clear parent_id, keep the current folder.
        if (newParentId === null) {
          if (dragged.parent_id === null) return; // already a root — nothing to do
          await runOptimisticMutation({
            optimistic: () => {
              dispatch({ type: 'patch', ids: [id], patch: { parent_id: null } });
            },
            apiCall: () => api.updateItem(id, { parent_id: null }),
            reconcile: (saved) => {
              dispatch({ type: 'upsert', items: [saved] });
            },
            rollback: () => {
              dispatch({ type: 'upsert', items: [dragged] });
            },
            onError: () => {
              showToastRef.current("Couldn't move task");
            },
          });
          return;
        }

        const newParent = current.find((item) => item.id === newParentId);
        // The target may have just been deleted/reconciled away.
        if (newParent === undefined) return;
        // Moving under a parent in a different folder — or in the same folder but a different
        // residency — drags the whole subtree along; a move that changes neither is a pure
        // parent change (no descendant writes).
        const { newFolderId, newDispatchedAt, newDispatched, cascades, descendantIds } =
          folderCascade(dragged, affected, newParent);

        await runOptimisticMutation({
          optimistic: () => {
            dispatch({
              type: 'patch',
              ids: [id],
              patch: {
                parent_id: newParentId,
                folder_id: newFolderId,
                dispatched_at: newDispatchedAt,
              },
            });
            if (cascades && descendantIds.length > 0) {
              dispatch({
                type: 'patch',
                ids: descendantIds,
                patch: { folder_id: newFolderId, dispatched_at: newDispatchedAt },
              });
            }
          },
          apiCall: () => {
            const requests = [
              api.updateItem(id, {
                parent_id: newParentId,
                folder_id: newFolderId,
                dispatched: newDispatched,
              }),
            ];
            if (cascades) {
              for (const descId of descendantIds) {
                requests.push(
                  api.updateItem(descId, { folder_id: newFolderId, dispatched: newDispatched }),
                );
              }
            }
            return Promise.all(requests);
          },
          reconcile: (rows) => {
            dispatch({ type: 'upsert', items: rows });
          },
          rollback: () => {
            dispatch({ type: 'upsert', items: affected });
          },
          onError: () => {
            showToastRef.current("Couldn't move task");
          },
        });
      },
      async reorderSubtask(id, { parentId, sortOrder }) {
        const current = tasksRef.current;
        const dragged = current.find((item) => item.id === id);
        if (dragged === undefined) return;
        const affected = collectSubtree(current, id);
        // A subtask may never land in a gap among its own descendants (nor "under itself") — the
        // same cycle guard reparentTask uses. `affected` is the row plus every descendant, so one
        // membership check rejects both.
        if (affected.some((item) => item.id === parentId)) return;

        // Same parent → a pure fractional-rank patch, no folder/descendant writes.
        if (dragged.parent_id === parentId) {
          await runOptimisticMutation({
            optimistic: () => {
              dispatch({ type: 'patch', ids: [id], patch: { sort_order: sortOrder } });
            },
            apiCall: () => api.updateItem(id, { sort_order: sortOrder }),
            reconcile: (saved) => {
              dispatch({ type: 'upsert', items: [saved] });
            },
            rollback: () => {
              dispatch({ type: 'upsert', items: [dragged] });
            },
            onError: () => {
              showToastRef.current("Couldn't move task");
            },
          });
          return;
        }

        // Cross-parent → re-parent + folder cascade (as reparentTask) AND set the new slot's rank.
        const newParent = current.find((item) => item.id === parentId);
        if (newParent === undefined) return;
        const { newFolderId, newDispatchedAt, newDispatched, cascades, descendantIds } =
          folderCascade(dragged, affected, newParent);

        await runOptimisticMutation({
          optimistic: () => {
            dispatch({
              type: 'patch',
              ids: [id],
              patch: {
                parent_id: parentId,
                folder_id: newFolderId,
                dispatched_at: newDispatchedAt,
                sort_order: sortOrder,
              },
            });
            if (cascades && descendantIds.length > 0) {
              dispatch({
                type: 'patch',
                ids: descendantIds,
                patch: { folder_id: newFolderId, dispatched_at: newDispatchedAt },
              });
            }
          },
          apiCall: () => {
            const requests = [
              api.updateItem(id, {
                parent_id: parentId,
                folder_id: newFolderId,
                dispatched: newDispatched,
                sort_order: sortOrder,
              }),
            ];
            if (cascades) {
              for (const descId of descendantIds) {
                requests.push(
                  api.updateItem(descId, { folder_id: newFolderId, dispatched: newDispatched }),
                );
              }
            }
            return Promise.all(requests);
          },
          reconcile: (rows) => {
            dispatch({ type: 'upsert', items: rows });
          },
          rollback: () => {
            dispatch({ type: 'upsert', items: affected });
          },
          onError: () => {
            showToastRef.current("Couldn't move task");
          },
        });
      },
      async deleteTask(id) {
        const affected = collectSubtree(tasksRef.current, id);
        if (affected.length === 0) return;
        // No reconcile — the rows are gone on success.
        await runOptimisticMutation({
          optimistic: () => {
            dispatch({ type: 'remove', ids: affected.map((item) => item.id) });
          },
          apiCall: () => api.deleteItem(id),
          rollback: () => {
            dispatch({ type: 'upsert', items: affected });
          },
          onError: () => {
            showToastRef.current("Couldn't delete task");
          },
        });
      },
      removeGatedItem(id) {
        // The gate's RPC clears parent_id, so a gated item is always a leaf here — drop
        // just that row (no subtree, no server call).
        dispatch({ type: 'remove', ids: [id] });
      },
      settleEpicConversion({ parentId, childIds }) {
        dispatch({ type: 'remove', ids: [parentId, ...childIds] });
      },
      async refreshVerdicts() {
        // Snapshot BEFORE the await, not after: this fetch can take a while, and if a
        // concurrent optimistic edit (setFolder/classifyItem/updateTask) or a realtime verdict
        // patches the row while it's in flight, `heldAtStart` must still reflect what this fetch
        // is actually answering for — not the store's state at fetch-completion time.
        const heldAtStart = new Map(tasksRef.current.map((item) => [item.id, item] as const));
        let rows: Item[];
        try {
          // GET /api/items always reads `task_items` (see `getItems` in `lib/data/items`), not
          // the raw `items` table: this reconcile inserts unheld rows below, and the view
          // already excludes anything gated into the Software Factory — so that insert can
          // never resurrect a gated item into the Inbox (see the interface doc).
          rows = await api.listItems({ status: 'all' });
        } catch {
          // A background reconcile fired by navigation — on failure keep the seeded/realtime
          // data as-is and stay silent (no rollback, no toast); the next navigation retries.
          return;
        }
        // The race guard: every reducer move (`patch`/`upsert`/`replace`/`remove`) that touches a
        // row creates a new object reference for it, so a row still `===` its pre-fetch snapshot
        // means nothing touched it while this fetch was in flight — a cheap, correct staleness
        // check. Skip anything that moved (including a row this fetch no longer holds a snapshot
        // for), so a stale verdict can never land on top of a newer local edit or its rollback.
        const currentById = new Map(tasksRef.current.map((item) => [item.id, item] as const));
        for (const row of rows) {
          const held = heldAtStart.get(row.id);
          if (held === undefined || currentById.get(row.id) !== held) continue;
          const patch = classifierVerdictPatch(held, row);
          if (patch !== null) dispatch({ type: 'patch', ids: [row.id], patch });
        }
        // Insert rows the fetch returned that this store has NEVER held — a second writer
        // (Comms' "Make Inbox item" action, a Siri capture via POST /api/items) created them
        // after this tab's own copy was seeded (ALF-246 gap). Guarded by `everHeldIdsRef`, not
        // `heldAtStart`/`currentById`: those two only prove nothing touched the row WHILE this
        // fetch was in flight, which misses a row removed (deleted, or gated away via
        // `removeGatedItem`/`settleEpicConversion`) just BEFORE the fetch started — such a row is
        // absent from both maps, so it would otherwise be inserted right back. An id this store
        // has ever held is never re-inserted, so a row this tab deleted or gated away — at any
        // point, not just mid-fetch — cannot come back from a stale fetch. It still also catches
        // the mid-flight case (e.g. this tab's own `addTask` reconciling its optimistic row to
        // this exact server id): `everHeldIdsRef` picks up that id the moment the reconcile's
        // dispatch commits, via the effect that syncs it off `tasks`, before this check runs.
        const newRows = rows.filter((row) => !everHeldIdsRef.current.has(row.id));
        if (newRows.length > 0) dispatch({ type: 'upsert', items: newRows });
      },
    }),
    // Stryker disable next-line ArrayDeclaration: AT_CEILING — a non-empty literal dep array holds a constant string that is Object.is-equal every render, so React never recomputes this memo; identical to [].
    [],
  );

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={tasks}>{children}</StateContext.Provider>
    </ActionsContext.Provider>
  );
}

/** The view a TaskList renders. Serializable so Server Components can pass it as a prop. */
export type TaskScope =
  | { type: 'inbox' }
  | { type: 'folder'; folderId: string }
  | { type: 'completed' };

/** Read the full (flat) item list. Throws if used outside a TasksProvider. */
export function useTasks(): Item[] {
  return useStateValue('useTasks');
}

/**
 * Derive the forest for one view by filtering the store, then building the tree.
 *
 * `sortMode` orders a FOLDER's top-level rows — the only view that ranks its tasks (the Inbox
 * keeps capture order and Completed keeps the tree as built). A caller that doesn't care about
 * order — one reading the view's ids rather than rendering them — can leave it at the default.
 */
export function useScopedTasks(
  scope: TaskScope,
  sortMode: TaskSortMode = DEFAULT_TASK_SORT,
): ItemNode[] {
  const items = useTasks();
  const scopeType = scope.type;
  // Stryker disable next-line ConditionalExpression: AT_CEILING — folderId is only read inside the scopeType==='folder' filter branch; for inbox/completed it is unused, so null vs undefined is unobservable.
  const folderId = scope.type === 'folder' ? scope.folderId : null;
  return React.useMemo(() => {
    const filtered = items.filter((item) => {
      if (scopeType === 'completed') return item.status === 'completed';
      // Active views (inbox / folder) keep BOTH active and completed items in scope so a
      // parent's completed children render under it (revealed by "Show completed"). A
      // subtree shares one folder bucket AND one residency (every folder write cascades both),
      // so filtering flat keeps each subtree intact for buildTree.
      if (scopeType === 'folder') return isDispatched(item) && item.folder_id === folderId;
      // Inbox: everything a human hasn't dispatched yet, whatever folder_id may already hold.
      return !isDispatched(item);
    });
    const forest = buildTree(filtered);
    if (scopeType === 'completed') return forest;
    // A completed ROOT belongs to the Completed view, not here — drop it (and its subtree).
    // Completed items only surface in an active view as descendants of an active task.
    const activeRoots = forest.filter((node) => node.status === 'active');
    // A folder ranks its roots by the chosen mode (priority-first or due-date-first); the Inbox
    // keeps buildTree's capture-first (newest) order.
    return scopeType === 'folder' ? sortNodesBy(activeRoots, sortMode) : activeRoots;
  }, [items, scopeType, folderId, sortMode]);
}

/** A folder's two badge counts (ALF-84): the amber "attention" tally and the red "overdue" tally. */
export interface FolderBadgeCounts {
  /** Active tasks needing attention — high-priority OR due today — that are NOT overdue (amber). */
  attention: number;
  /** Active tasks past due (due strictly before today), the most urgent bucket (red). */
  overdue: number;
}

/**
 * Per-folder badge counts (ALF-84), keyed by `folder_id`: an **overdue** tally (red) and an
 * **attention** tally (amber). Returns a map so a folder list can look up each folder's counts in
 * its existing `folders.map(...)` without N hook calls. Derived from the shared store via
 * `useMemo`, so both update optimistically with every capture, completion, due-date edit,
 * priority change, and drag-to-folder.
 *
 * The two buckets are **disjoint** — every counted task lands in exactly one — so the numbers
 * never double-count the same task:
 * - **overdue** (red): active, resident in a folder, and past due (`isPastDue`) — an untimed
 *   task once its day has passed, a timed one from its minute. Past-due takes precedence, so a
 *   high-priority overdue task counts here, not in attention.
 * - **attention** (amber): active, resident in a folder, NOT overdue, and either high-priority
 *   (regardless of due date — a high-priority task with no due date still counts) OR due today.
 *
 * The tally counts **residency, not location**: an item still in the Inbox never counts, even
 * when it already carries a folder, or it would inflate that folder's badge from inside the
 * Inbox. Completed tasks never count either. A `due_date` implies the row is a task (the DB
 * `items_task_only_fields` constraint), and subtasks share their ancestor's folder and residency,
 * so these flat counts include nested subtasks.
 *
 * One minute-clock serves the whole map, so a timed task moves from amber to red at its minute
 * without a reload.
 */
export function useFolderBadgeCounts(): Record<string, FolderBadgeCounts> {
  const items = useTasks();
  const now = lateness(useNow(60_000), useHydrated());
  return React.useMemo(() => {
    const today = localISODate(now);
    const counts: Record<string, FolderBadgeCounts> = {};
    const bump = (folderId: string, key: keyof FolderBadgeCounts) => {
      const bucket = (counts[folderId] ??= { attention: 0, overdue: 0 });
      bucket[key] += 1;
    };
    for (const item of items) {
      const folderId = residentFolderId(item);
      if (folderId === null) continue;
      if (item.status !== 'active') continue;
      if (
        item.due_date !== null &&
        isPastDue(item.due_date, normalizeDueTime(item.due_time), now)
      ) {
        bump(folderId, 'overdue');
        continue;
      }
      // Not past due: a due date that is today-or-earlier can only be today here.
      const isDueToday =
        item.due_date !== null && localISODate(parseDueDate(item.due_date)) <= today;
      if (item.priority === 'high' || isDueToday) {
        bump(folderId, 'attention');
      }
    }
    return counts;
  }, [items, now]);
}

/**
 * The cross-cutting **By-Priority** forest (ALF-37 / ALF-101): every top-level (parentless) task
 * across Inbox and every folder, ranked by how much it needs attention, each returned as a full
 * `ItemNode` with its subtree so the By-Priority rows are normal task components — checkbox +
 * expandable subtasks (ALF-101), not a flat read-only index. Derived entirely from the seeded
 * store — no extra fetch — exactly as `useBacklog` derives the Code backlog.
 *
 * Each top-level task is ranked by its **effective key**: the best (most important, then most
 * urgent) of the task itself AND its *active* descendants (a completed subtask's urgency is
 * moot). So a Low-priority parent hiding a High/overdue active subtask floats up. The badge on
 * a row still shows the task's OWN priority — the rollup affects ordering only.
 *
 * Order: rank ascending (High → Medium → Low → unprioritised), then due ascending (earliest /
 * most overdue first; no due date sorts last), then `created_at` as the stable final tiebreak.
 * Completed top-level tasks are hidden unless `showCompleted`; a task's own subtree (built from
 * the whole list) always travels with it, so a completed subtask still renders in context when its
 * parent is expanded.
 */
export function useTasksByPriority({ showCompleted }: { showCompleted: boolean }): ItemNode[] {
  const items = useTasks();
  return React.useMemo(() => rankByPriority(items, showCompleted), [items, showCompleted]);
}

/**
 * The cross-cutting **Today** forest (ALF-106): every top-level task that is due today or already
 * overdue — by its own due date, or through a still-active subtask that is — ordered most overdue
 * first. The urgency-led counterpart of `useTasksByPriority`, derived from the same seeded store
 * with no extra fetch, so a due-date edit or a completion re-ranks the list instantly.
 *
 * Completed top-level tasks are hidden unless `showCompleted`; each kept task travels with its
 * whole subtree, so its subtasks still render when the row is expanded. See `rankDueToday` for
 * the rule itself.
 */
export function useTasksDueToday({ showCompleted }: { showCompleted: boolean }): ItemNode[] {
  const items = useTasks();
  // The day comes from a ticking clock, not a read inside the memo: a tab left open overnight
  // would otherwise keep yesterday's "today" until some edit happened to re-derive the list.
  const today = localISODate(useNow(60_000));
  return React.useMemo(
    () => rankDueToday(buildTree(items), showCompleted, today),
    [items, showCompleted, today],
  );
}

/**
 * The **Week Plan** forest (ALF-235): the top-level items a weekly review created against
 * `planId`, in plan order, completed ones included, each with its subtree. Derived from the seeded
 * store like the other cross-cutting views, so ticking one off in the list moves it instantly. See
 * `plannedRoots` for the rule itself.
 */
export function useWeeklyPlanTasks(planId: string): ItemNode[] {
  const items = useTasks();
  return React.useMemo(() => plannedRoots(buildTree(items), planId), [items, planId]);
}

/** Read the task mutation actions. Throws if used outside a TasksProvider. */
export function useTaskActions(): TaskActions {
  return useActions('useTaskActions');
}
