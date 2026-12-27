import {
  type TaskPriority,
  compareKey,
  compareKeyByDue,
  isPriorityLevel,
  ownKey,
  priorityOption,
  priorityRank,
  rankByPriority,
  rankTasks,
} from '@/lib/priority';
import { stableSorted } from '@/lib/sort';
import { buildTree } from '@/lib/tree';
import type { Item } from '@/lib/types';

/** A minimal item carrying only the fields the priority key reads. */
function item(priority: TaskPriority | null, due_date: string | null): Item {
  return {
    id: 'i',
    title: 't',
    notes: null,
    source_url: null,
    raw_capture: null,
    item_type: 'task',
    created_at: '2026-01-01T00:00:00Z',
    due_date,
    status: 'active',
    completed_at: null,
    folder_id: null,
    dispatched_at: null,
    parent_id: null,
    occurrence_index: null,
    priority,
    recurrence: null,
    recurrence_series_id: null,
    intended_project_id: null,
    intended_epic_id: null,
    sort_order: 0,
    classified_at: null,
    classified_provider: null,
    classified_model: null,
    classified_prompt_version: null,
    classified_guess: null,
    classify_attempts: 0,
    weekly_plan_id: null,
  };
}

describe('priorityRank', () => {
  it('ranks high < medium < low < null (unprioritised last)', () => {
    expect(priorityRank('high')).toBe(0);
    expect(priorityRank('medium')).toBe(1);
    expect(priorityRank('low')).toBe(2);
    expect(priorityRank(null)).toBe(3);
  });

  it('ranks a missing priority (undefined) last, like null', () => {
    // A row whose `priority` the read layer never surfaced arrives as `undefined`, not `null`;
    // it must still rank as unprioritised rather than producing a NaN rank that scrambles order.
    expect(priorityRank(undefined)).toBe(3);
  });
});

describe('isPriorityLevel', () => {
  it('is true only for a real level, false for null and undefined', () => {
    expect(isPriorityLevel('high')).toBe(true);
    expect(isPriorityLevel('medium')).toBe(true);
    expect(isPriorityLevel('low')).toBe(true);
    expect(isPriorityLevel(null)).toBe(false);
    expect(isPriorityLevel(undefined)).toBe(false);
  });
});

describe('priorityOption', () => {
  it('maps each level to its label', () => {
    expect(priorityOption('high')?.label).toBe('High');
    expect(priorityOption('medium')?.label).toBe('Medium');
    expect(priorityOption('low')?.label).toBe('Low');
  });

  it('returns undefined for null or a missing (undefined) priority instead of throwing', () => {
    // The crash this guards: a `task_items` row without a `priority` column → `undefined` →
    // a blind `const { label } = priorityOption(value)` white-screens the whole list.
    expect(priorityOption(null)).toBeUndefined();
    expect(priorityOption(undefined)).toBeUndefined();
  });
});

describe('ownKey', () => {
  it('reads the rank from priority and the due as a parsed timestamp', () => {
    const key = ownKey(item('medium', '2026-06-25'));
    expect(key.rank).toBe(1);
    expect(key.due).toBe(Date.parse('2026-06-25'));
  });

  it('uses Infinity for the due when there is no due date', () => {
    expect(ownKey(item('high', null)).due).toBe(Infinity);
  });
});

describe('compareKey', () => {
  it('orders by level first (high → medium → low → unprioritised)', () => {
    const keys = [
      item(null, null),
      item('low', null),
      item('high', null),
      item('medium', null),
    ].map((i) => ownKey(i));
    const order = stableSorted(keys, compareKey);
    expect(order.map((k) => k.rank)).toStrictEqual([0, 1, 2, 3]);
  });

  it('within a level, orders earlier due first and no-due last', () => {
    const dated = ownKey(item('high', '2026-06-10'));
    const earlier = ownKey(item('high', '2026-06-01'));
    const noDue = ownKey(item('high', null));
    expect(stableSorted([dated, noDue, earlier], compareKey)).toStrictEqual([
      earlier,
      dated,
      noDue,
    ]);
  });
});

/** A full Item with task-relevant overrides for the ranking tests. */
function task(id: string, overrides: Partial<Item> = {}): Item {
  return {
    ...item(overrides.priority ?? null, overrides.due_date ?? null),
    id,
    title: id,
    status: overrides.status ?? 'active',
    parent_id: overrides.parent_id ?? null,
    created_at: overrides.created_at ?? '2026-01-01T00:00:00Z',
  };
}

/** Rank the built forest of a flat item list, and read back the root ids in order. */
function ranked(items: Item[], compare = compareKey): string[] {
  return rankTasks(buildTree(items), compare).map((node) => node.id);
}

describe('rankTasks', () => {
  it('ranks a parent by its highest-ranked descendant at any depth', () => {
    expect(
      ranked([
        task('medium', { priority: 'medium' }),
        task('parent', { priority: 'low' }),
        task('child', { parent_id: 'parent' }),
        task('grandchild', { priority: 'high', parent_id: 'child' }),
      ]),
    ).toStrictEqual(['parent', 'medium']);
  });

  it('ignores a completed subtask and everything beneath it', () => {
    expect(
      ranked([
        task('medium', { priority: 'medium' }),
        task('parent', { priority: 'low' }),
        task('done', { status: 'completed', priority: 'high', parent_id: 'parent' }),
        task('under-done', { priority: 'high', parent_id: 'done' }),
      ]),
    ).toStrictEqual(['medium', 'parent']);
  });

  it('takes one descendant WHOLE key, never one level paired with another date', () => {
    // The parent holds an undated High and a dated Low. Its key is (High, undated) — not a
    // (High, January) blend — so a High task that has a date stays above it.
    expect(
      ranked([
        task('parent'),
        task('high-undated', { priority: 'high', parent_id: 'parent' }),
        task('low-january', { priority: 'low', due_date: '2026-01-01', parent_id: 'parent' }),
        task('high-june', { priority: 'high', due_date: '2026-06-01' }),
      ]),
    ).toStrictEqual(['high-june', 'parent']);
  });

  it('rolls up by the comparator it orders by: the due one picks the most urgent descendant', () => {
    const items = [
      task('march', { due_date: '2026-03-01' }),
      task('parent'),
      task('high-undated', { priority: 'high', parent_id: 'parent' }),
      task('low-january', { priority: 'low', due_date: '2026-01-01', parent_id: 'parent' }),
    ];

    expect(ranked(items, compareKeyByDue)).toStrictEqual(['parent', 'march']);
  });

  it('breaks a tie by creation order, oldest first', () => {
    expect(
      ranked([
        task('newer', { created_at: '2026-01-02T00:00:00Z' }),
        task('older', { created_at: '2026-01-01T00:00:00Z' }),
      ]),
    ).toStrictEqual(['older', 'newer']);
  });
});

describe('rankByPriority', () => {
  it('lists top-level tasks only, ordered High → Medium → Low → unprioritised', () => {
    const ranked = rankByPriority(
      [
        task('none'),
        task('low', { priority: 'low' }),
        task('high', { priority: 'high' }),
        task('medium', { priority: 'medium' }),
        task('sub', { priority: 'low', parent_id: 'high' }), // a subtask, not its own row
      ],
      false,
    );
    expect(ranked.map((t) => t.id)).toStrictEqual(['high', 'medium', 'low', 'none']);
  });

  it('rolls a High/overdue ACTIVE subtask up so its Low parent outranks a Medium task', () => {
    const ranked = rankByPriority(
      [
        task('medium', { priority: 'medium' }),
        task('lowParent', { priority: 'low' }),
        task('urgentChild', { priority: 'high', due_date: '2026-06-01', parent_id: 'lowParent' }),
      ],
      false,
    );
    expect(ranked.map((t) => t.id)).toStrictEqual(['lowParent', 'medium']);
  });

  it('does NOT let a completed subtask lift its parent', () => {
    const ranked = rankByPriority(
      [
        task('medium', { priority: 'medium' }),
        task('lowParent', { priority: 'low' }),
        task('doneChild', { priority: 'high', status: 'completed', parent_id: 'lowParent' }),
      ],
      false,
    );
    expect(ranked.map((t) => t.id)).toStrictEqual(['medium', 'lowParent']);
  });

  it('hides completed top-level tasks unless showCompleted is set', () => {
    const items = [
      task('active', { priority: 'high' }),
      task('done', { priority: 'high', status: 'completed' }),
    ];
    expect(rankByPriority(items, false).map((t) => t.id)).toStrictEqual(['active']);
    expect(rankByPriority(items, true).map((t) => t.id)).toStrictEqual(['active', 'done']);
  });
});
