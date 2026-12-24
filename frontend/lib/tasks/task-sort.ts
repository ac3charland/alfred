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
 * How a task list orders its top-level tasks: by **priority** (importance first) or by **due date**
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

/** Each mode's rule: which of two keys wins a subtree, and how two tasks' winners compare. */
const RANKINGS: Record<
  TaskSortMode,
  {
    best: (a: PriorityKey, b: PriorityKey) => PriorityKey;
    compare: (a: PriorityKey, b: PriorityKey) => number;
  }
> = {
  priority: { best: bestKey, compare: compareKey },
  due: { best: bestKeyByDue, compare: compareKeyByDue },
};

/**
 * The key a task ranks by: the best of its own and every **active** descendant's, at any depth.
 * A completed subtask is skipped along with its subtree — its urgency is moot.
 */
function subtreeKey<T extends Item & { children: T[] }>(node: T, mode: TaskSortMode): PriorityKey {
  let key = ownKey(node);
  for (const child of node.children) {
    if (child.status === 'active') key = RANKINGS[mode].best(key, subtreeKey(child, mode));
  }
  return key;
}

/**
 * **The** task ranking: every view that orders tasks by priority or urgency calls this. Orders the
 * top-level nodes it's handed by `mode`, returning a new array. Each node is ranked by the best key
 * in its subtree (see {@link subtreeKey}), so a Low parent hiding a High subtask ranks as High;
 * `created_at` (oldest first) is the final stable tiebreak. The rollup affects ordering only.
 *
 * Children are left **exactly as received**: a subtask group keeps the `sort_order` order
 * `buildTree` applied (creation order by default, the manual order once dragged), so neither mode
 * reorders a subtask list.
 */
export function sortNodesBy<T extends Item & { children: T[] }>(
  nodes: readonly T[],
  mode: TaskSortMode,
): T[] {
  const keyed = nodes.map((node) => ({ node, key: subtreeKey(node, mode) }));
  return stableSorted(
    keyed,
    (a, b) =>
      RANKINGS[mode].compare(a.key, b.key) ||
      Date.parse(a.node.created_at) - Date.parse(b.node.created_at),
  ).map(({ node }) => node);
}
