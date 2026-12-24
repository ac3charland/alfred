import { CalendarClock, ListOrdered } from 'lucide-react';

import type { SortOption } from '@/components/atoms/sort-menu';
import { type KeyComparator, compareKey, compareKeyByDue, rankNodes } from '@/lib/priority';
import type { Item } from '@/lib/types';

/**
 * How a folder orders its top-level tasks: by **priority** (importance first) or by **due date**
 * (urgency first). Both fall back on the other signal, so the choice is which one leads — not
 * which one is used.
 */
export type TaskSortMode = 'priority' | 'due';

/** The modes in menu order. */
export const TASK_SORT_OPTIONS: readonly SortOption<TaskSortMode>[] = [
  { value: 'priority', label: 'Priority', icon: ListOrdered },
  { value: 'due', label: 'Due date', icon: CalendarClock },
];

/**
 * The mode a folder rests at until you pick another — priority, the order every folder has shown
 * since tasks gained a level, so nothing moves for a user who never opens the sort menu.
 */
export const DEFAULT_TASK_SORT: TaskSortMode = 'priority';

const COMPARATORS: Record<TaskSortMode, KeyComparator> = {
  priority: compareKey,
  due: compareKeyByDue,
};

/**
 * Order the **top-level** nodes it's handed by `mode`, returning a new array. Each node is ranked
 * by its subtree's best key (`effectiveKey`) — the same rollup the By-Priority and Today views use
 * — so a parent hiding a High or soon-due active subtask floats up. Children are left **exactly as
 * received**: a subtask group keeps the `sort_order` order `buildTree` applied, so neither mode
 * reorders a subtask list.
 */
export function sortNodesBy<T extends Item & { children: T[] }>(
  nodes: readonly T[],
  mode: TaskSortMode,
): T[] {
  return rankNodes(nodes, COMPARATORS[mode]);
}
