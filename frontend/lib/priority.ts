import { ChevronsDown, ChevronsUp, Equal, type LucideIcon } from 'lucide-react';

import type { BadgeProperties } from '@/components/atoms/badge';
import { stableSorted } from '@/lib/sort';
import type { Item, ItemPriority } from '@/lib/types';

/**
 * The discrete task priority (ALF-37): High / Medium / Low, or `null` for unprioritised.
 * Derived from the DB enum so the level set stays single-sourced with the schema.
 */
export type TaskPriority = ItemPriority;

/**
 * One priority level's presentation: the menu/select label, the lucide icon, and the
 * {@link Badge} variant. The single source consumed by BOTH `PrioritySelect` (the editor
 * control) and `PriorityChip` (the row badge) so the two never drift — the same pattern as
 * `lib/recurrence/presets.ts`. Ordered high → low (the rank order).
 */
export interface PriorityOption {
  value: TaskPriority;
  label: string;
  icon: LucideIcon;
  badgeVariant: NonNullable<BadgeProperties['variant']>;
  /**
   * The level's accent text colour, for an icon shown against a neutral surface — the picker
   * menu's level glyphs and the detail chip. (Distinct from `badgeVariant`, whose Low is a muted
   * grey pill; here Low reads blue.)
   */
  iconClass: string;
}

const OPTIONS: Record<TaskPriority, PriorityOption> = {
  high: {
    value: 'high',
    label: 'High',
    icon: ChevronsUp,
    badgeVariant: 'destructive',
    iconClass: 'text-accent-red',
  },
  medium: {
    value: 'medium',
    label: 'Medium',
    icon: Equal,
    badgeVariant: 'alert',
    iconClass: 'text-accent-amber',
  },
  low: {
    value: 'low',
    label: 'Low',
    icon: ChevronsDown,
    badgeVariant: 'muted',
    iconClass: 'text-accent-blue',
  },
};

/** The levels in rank order (High → Medium → Low) — the menu / select order. */
export const PRIORITY_OPTIONS: readonly PriorityOption[] = [
  OPTIONS.high,
  OPTIONS.medium,
  OPTIONS.low,
];

/**
 * Narrow to a real level (`high` / `medium` / `low`), excluding BOTH `null` and `undefined`.
 * The render gates use this instead of a bare `!== null` so a row whose `priority` the read
 * layer never surfaced (a `task_items` view predating the column yields `undefined`, not `null`)
 * is treated as unprioritised — not waved through to a lookup that then misses.
 */
export function isPriorityLevel(value: TaskPriority | null | undefined): value is TaskPriority {
  return value !== null && value !== undefined;
}

/**
 * The option metadata for a level, or `undefined` when there is none to show — `null`/`undefined`
 * (unprioritised) or any value that isn't a known level. The return type is honest about the miss
 * so callers can't `const { label } = priorityOption(value)` blindly: a `task_items` row can arrive
 * with no `priority` at all (→ `undefined`), and destructuring the absent option crashes the page.
 */
export function priorityOption(value: TaskPriority | null | undefined): PriorityOption | undefined {
  return isPriorityLevel(value) ? OPTIONS[value] : undefined;
}

// Lower rank = higher in the list. Unset (null/undefined) ranks last.
const RANK: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };

export function priorityRank(p: TaskPriority | null | undefined): number {
  return isPriorityLevel(p) ? RANK[p] : 3;
}

/**
 * A task's importance/urgency, compared lexicographically: level first (lower rank wins),
 * then due (earlier = more urgent; no due date sorts last via `Infinity`).
 */
export interface PriorityKey {
  rank: number;
  due: number;
}

export function ownKey(i: Item): PriorityKey {
  return { rank: priorityRank(i.priority), due: i.due_date ? Date.parse(i.due_date) : Infinity };
}

/** The more important / urgent of two keys: higher level wins, then the earlier due date. */
export function bestKey(a: PriorityKey, b: PriorityKey): PriorityKey {
  if (a.rank !== b.rank) return a.rank < b.rank ? a : b;
  return a.due <= b.due ? a : b;
}

/** Sort comparator: rank ascending, then due ascending. */
export function compareKey(a: PriorityKey, b: PriorityKey): number {
  return a.rank - b.rank || a.due - b.due;
}

/**
 * The urgency-first counterpart of {@link compareKey}: due ascending (earliest first, an undated
 * task last via its key's `Infinity`), with the level as the tiebreak among tasks sharing a date.
 * Compares the dates rather than subtracting them, so two undated tasks tie at 0 instead of
 * yielding `Infinity - Infinity`.
 */
export function compareKeyByDue(a: PriorityKey, b: PriorityKey): number {
  if (a.due !== b.due) return a.due < b.due ? -1 : 1;
  return a.rank - b.rank;
}

/** The more URGENT of two keys: the earlier due date wins, then the higher level. */
export function bestKeyByDue(a: PriorityKey, b: PriorityKey): PriorityKey {
  return compareKeyByDue(a, b) <= 0 ? a : b;
}

/**
 * Which signal leads a ranking: the **priority** level (importance first, due date breaking a tie)
 * or the **due** date (urgency first, the level breaking a tie). Every task ranking in the app —
 * By-Priority, Today, and a folder's sort — is one of these two.
 */
export type RankLead = 'priority' | 'due';

const RULES: Record<
  RankLead,
  {
    compare: (a: PriorityKey, b: PriorityKey) => number;
    best: (a: PriorityKey, b: PriorityKey) => PriorityKey;
  }
> = {
  priority: { compare: compareKey, best: bestKey },
  due: { compare: compareKeyByDue, best: bestKeyByDue },
};

/** The minimal tree shape a ranking walks: an item plus its (built) children. */
export type RankNode = Item & { children: readonly RankNode[] };

/**
 * A task's **effective key** — the single rollup every ranking uses (ALF-314): the best of the
 * task's own key and every *active* descendant's, recursively, by `lead`. So a Low parent hiding a
 * High (or overdue) active subtask ranks as that subtask does; a completed subtask — and the
 * subtree beneath it — is moot. The row's badge still shows the task's OWN values; the rollup
 * affects ordering only.
 */
export function effectiveKey(node: RankNode, lead: RankLead = 'priority'): PriorityKey {
  const { best } = RULES[lead];
  let key = ownKey(node);
  for (const child of node.children) {
    if (child.status === 'active') key = best(key, effectiveKey(child, lead));
  }
  return key;
}

/**
 * Order top-level nodes by their {@link effectiveKey} under `lead`, `created_at` (oldest first) as
 * the final stable tiebreak, returning a new array. Children are left exactly as received. The one
 * ranking behind By-Priority, Today, and the folder sort, so the screens can never disagree.
 */
export function rankNodes<T extends RankNode>(nodes: readonly T[], lead: RankLead): T[] {
  const { compare } = RULES[lead];
  // Key each node once up front — the rollup walks a whole subtree, so recomputing it per
  // comparison would re-walk it O(n) times.
  const keyed = nodes.map((node) => ({ node, key: effectiveKey(node, lead) }));
  return stableSorted(
    keyed,
    (a, b) =>
      compare(a.key, b.key) || Date.parse(a.node.created_at) - Date.parse(b.node.created_at),
  ).map(({ node }) => node);
}

/**
 * Rank the top-level roots of a built forest for the By-Priority view (ALF-37): High → Medium →
 * Low → unprioritised by {@link effectiveKey}, earlier due date first within a level, `created_at`
 * as the final stable tiebreak. Only parentless roots are ranked (a row whose parent is missing
 * from the list is not a top-level task), and completed ones are dropped unless `showCompleted`.
 */
export function rankByPriority<T extends RankNode>(
  roots: readonly T[],
  showCompleted: boolean,
): T[] {
  const visible = roots.filter(
    (node) => node.parent_id === null && (showCompleted || node.status === 'active'),
  );
  return rankNodes(visible, 'priority');
}
