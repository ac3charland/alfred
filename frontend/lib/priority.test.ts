import {
  type TaskPriority,
  bestKey,
  compareKey,
  isPriorityLevel,
  ownKey,
  priorityOption,
  priorityRank,
} from '@/lib/priority';
import { stableSorted } from '@/lib/sort';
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

describe('bestKey', () => {
  it('picks the higher priority level regardless of due date', () => {
    const high = ownKey(item('high', null)); // no due date
    const low = ownKey(item('low', '2026-01-01')); // earlier due, lower level
    expect(bestKey(high, low)).toBe(high);
    expect(bestKey(low, high)).toBe(high);
  });

  it('within the same level, picks the earlier due date', () => {
    const earlier = ownKey(item('medium', '2026-06-01'));
    const later = ownKey(item('medium', '2026-06-30'));
    expect(bestKey(earlier, later)).toBe(earlier);
    expect(bestKey(later, earlier)).toBe(earlier);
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
