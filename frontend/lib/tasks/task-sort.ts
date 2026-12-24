import { CalendarClock, ListOrdered, type LucideIcon } from 'lucide-react';

import {
  type PriorityKey,
  bestKey,
  bestKeyByDue,
  compareKey,
  compareKeyByDue,
  ownKey,
} from '@/lib/priority';
import { stableSorted } from '@/lib/sort';
import type { Item } from '@/lib/types';

/**
 * How top-level tasks are ranked: by **priority** (importance first) or by **due date**
 * (urgency first). Both fall back on the other signal, so the choice is which one leads — not
 * which one is used.
 */
export type TaskSortMode = 'priority' | 'due';

/** One sort mode's presentation: the menu label and its lucide glyph. */
export interface TaskSortOption {
  value: TaskSortMode;
  label: string;
  icon: LucideIcon;
}

const OPTIONS: Record<TaskSortMode, TaskSortOption> = {
  priority: { value: 'priority', label: 'Priority', icon: ListOrdered },
  due: { value: 'due', label: 'Due date', icon: CalendarClock },
};

/** The modes in menu order. */
export const TASK_SORT_OPTIONS: readonly TaskSortOption[] = [OPTIONS.priority, OPTIONS.due];

/**
 * The mode a folder rests at until you pick another — priority, the order every folder has shown
 * since tasks gained a level, so nothing moves for a user who never opens the sort menu.
 */
export const DEFAULT_TASK_SORT: TaskSortMode = 'priority';

/** The option metadata for a mode. Total over the union, so it never misses. */
export function taskSortOption(mode: TaskSortMode): TaskSortOption {
  return OPTIONS[mode];
}

interface Ranking {
  /** Which of two keys from the same subtree speaks for it. */
  best: (a: PriorityKey, b: PriorityKey) => PriorityKey;
  compare: (a: PriorityKey, b: PriorityKey) => number;
}

const RANKINGS: Record<TaskSortMode, Ranking> = {
  priority: { best: bestKey, compare: compareKey },
  due: { best: bestKeyByDue, compare: compareKeyByDue },
};

/**
 * The key a task ranks by: the best of its own and every **active** descendant's, at any depth.
 * A completed subtask is skipped along with everything beneath it — its urgency is moot.
 */
function effectiveKey<T extends Item & { children: T[] }>(
  node: T,
  best: Ranking['best'],
): PriorityKey {
  let key = ownKey(node);
  for (const child of node.children) {
    if (child.status === 'active') key = best(key, effectiveKey(child, best));
  }
  return key;
}

/**
 * THE task ranking: every view that ranks tasks (a folder, By-Priority, Today) goes through here.
 * Orders the **top-level** nodes it's handed by `mode`, returning a new array.
 *
 * Each node is ranked by its {@link effectiveKey}, so a parent sits where its most important (or
 * most urgent) open subtask would, with `created_at` (oldest first) as the final stable
 * tiebreak. A row's badges still show its OWN priority and date. Children are left **exactly as
 * received**: a subtask group keeps the `sort_order` order `buildTree` applied (creation order by
 * default, the manual order once dragged), so neither mode reorders a subtask list.
 */
export function sortNodesBy<T extends Item & { children: T[] }>(
  nodes: readonly T[],
  mode: TaskSortMode,
): T[] {
  const { best, compare } = RANKINGS[mode];
  return stableSorted(
    nodes,
    (a, b) =>
      compare(effectiveKey(a, best), effectiveKey(b, best)) ||
      (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0),
  );
}
