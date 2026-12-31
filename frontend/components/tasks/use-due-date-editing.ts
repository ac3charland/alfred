import { normalizeDueTime, todayISODate } from '@/lib/date-utils';
import { useTaskActions } from '@/lib/stores/tasks-store';
import type { ItemNode } from '@/lib/tree';

/**
 * The auto-saving due-date writes behind every due chip and picker on a task: one set of rules,
 * whichever row or panel the value is edited from. A failed write needs no handling here — the
 * store has already rolled the row back.
 */
export function useDueDateEditing(node: ItemNode) {
  const { updateTask } = useTaskActions();

  // Setting a date is a bare patch.
  const selectDueDate = async (iso: string) => {
    if (iso === (node.due_date ?? '')) return;
    try {
      await updateTask(node.id, { due_date: iso });
    } catch {
      // Rolled back by the store.
    }
  };

  // Clearing the date clears its time with it — sent explicitly (when there is one) so the
  // optimistic row is right before the server answers; the database clears it either way. A
  // recurrence rule goes too: it has nowhere to anchor without a due date.
  const clearDueDate = async () => {
    if (node.due_date === null) return;
    try {
      await updateTask(node.id, {
        due_date: null,
        ...(normalizeDueTime(node.due_time) !== null && { due_time: null }),
        ...(node.recurrence !== null && { recurrence: null }),
      });
    } catch {
      // Rolled back by the store.
    }
  };

  // A committed time (or null from the picker's ×). A date move keeps the time, so this is the
  // only write that changes it. A time on an undated task dates it today — no time floats without
  // a day (the same way the Repeat chip stamps today as its anchor).
  const setDueTime = async (time: string | null) => {
    if (time === normalizeDueTime(node.due_time)) return;
    try {
      await updateTask(
        node.id,
        node.due_date === null && time !== null
          ? { due_date: todayISODate(), due_time: time }
          : { due_time: time },
      );
    } catch {
      // Rolled back by the store.
    }
  };

  return { selectDueDate, clearDueDate, setDueTime };
}
