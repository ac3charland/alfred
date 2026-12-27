import type { CodeItem } from '@/lib/types';

/** A priority nudge re-ranks on screen instantly; only the network sync waits this long. */
export const PRIORITY_SYNC_DEBOUNCE_MS = 200;

export interface PriorityValue {
  itemId: string;
  priority: number | null;
}

/** One priority write already applied on screen and still owed to the server. */
export interface PriorityWrite {
  send: () => Promise<CodeItem[]>;
  /** The priorities this write overwrote on screen, restored if it never reaches the server. */
  undo: PriorityValue[];
  onFailure: () => void;
  /** Consecutive unsent writes sharing a key collapse into the latest one (idempotent jumps). */
  coalesceKey?: string;
}

export interface PriorityOutbox {
  enqueue: (write: PriorityWrite) => void;
  /**
   * Offer a priority the server reported out of band (Realtime). True means the caller must not
   * apply it: it echoes one of our own writes, or writes are still owed and it is held back so it
   * can't overwrite a newer click.
   */
  hold: (value: PriorityValue) => boolean;
}

/**
 * The single ordered queue behind every Backlog priority write. A chevron swap is RELATIVE, so the
 * server must run writes one at a time in the order they were clicked, whichever row or control
 * they came from; and a response describes the ranking as of ITS write, so server priorities are
 * applied only once nothing is left owing (ALF-250).
 */
export function createPriorityOutbox({
  onRow,
  setPriority,
}: {
  /** Reconcile a returned row's non-priority columns, immediately. */
  onRow: (row: CodeItem) => void;
  setPriority: (value: PriorityValue) => void;
}): PriorityOutbox {
  const queue: PriorityWrite[] = [];
  let sending = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const confirmed = new Map<string, number | null>();
  // Each row's answered writes whose Realtime echo hasn't arrived, oldest first. An echo can land
  // after the queue is idle, and applying it would replay a rank the row has since left.
  const echoes = new Map<string, (number | null)[]>();

  async function drain(): Promise<void> {
    if (sending) return;
    sending = true;
    // A pending timer means clicks are still arriving: stop, and let it restart the drain.
    while (timer === undefined) {
      const write = queue.shift();
      if (write === undefined) break;
      try {
        for (const row of await write.send()) {
          confirmed.set(row.item_id, row.priority);
          echoes.set(row.item_id, [...(echoes.get(row.item_id) ?? []), row.priority]);
          onRow(row);
        }
      } catch {
        // This write and everything queued behind it never reached the server — undo them,
        // newest first, so each undo exactly cancels its own write.
        queue.unshift(write);
        for (let failed = queue.pop(); failed !== undefined; failed = queue.pop()) {
          for (const value of failed.undo) setPriority(value);
        }
        globalThis.clearTimeout(timer);
        timer = undefined;
        write.onFailure();
      }
    }
    sending = false;
    if (queue.length > 0) return;
    for (const [itemId, priority] of confirmed) setPriority({ itemId, priority });
    confirmed.clear();
  }

  return {
    enqueue(write) {
      const tail = queue.at(-1);
      if (write.coalesceKey !== undefined && tail?.coalesceKey === write.coalesceKey) {
        // The earlier click never goes out, so a failure rolls back to before IT.
        queue[queue.length - 1] = { ...write, undo: tail.undo };
      } else {
        queue.push(write);
      }
      globalThis.clearTimeout(timer);
      timer = globalThis.setTimeout(() => {
        timer = undefined;
        void drain();
      }, PRIORITY_SYNC_DEBOUNCE_MS);
    },
    hold({ itemId, priority }) {
      const owed = echoes.get(itemId) ?? [];
      const index = owed.indexOf(priority);
      if (index !== -1) {
        // Echoes arrive in commit order, so any older one still listed was missed.
        owed.splice(0, index + 1);
        return true;
      }
      // Someone else's change, committed after whatever we were still listening for.
      echoes.delete(itemId);
      if (!sending && queue.length === 0) return false;
      confirmed.set(itemId, priority);
      return true;
    },
  };
}
