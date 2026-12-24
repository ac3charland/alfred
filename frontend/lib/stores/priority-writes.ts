import type { CodeItem, CodeRank } from '@/lib/types';

/**
 * The one channel every Backlog rank write goes through (ALF-250). The store has already applied
 * the change on screen; this keeps the server, and what the server says back, from disagreeing
 * with it:
 *
 * - **One request at a time, in click order.** A swap is relative, so two that overtake each other
 *   leave the database ordered differently from the screen.
 * - **No server rank lands while a write is waiting.** A reply describes the state before the later
 *   clicks, so writing it would rewind them, and the next click would swap against that rewind.
 * - **Once the queue empties, every rank is re-read.** A reply names only the rows it was asked
 *   about, while a respace rewrites them all, and another tab or device can move any of them.
 *
 * Each request carries a deadline (`api-client`), so one the server never answers fails like any
 * other instead of holding the queue.
 */

export interface PriorityWrite {
  send: () => Promise<CodeItem[]>;
  /** The ranks the optimistic apply replaced, restored if this write never lands. */
  undo: { itemId: string; priority: number | null }[];
  onFailure: () => void;
}

interface PriorityWritesStore {
  /** Reconcile a reply's rows; `withPriority` is false while later writes are still queued. */
  applyRows: (rows: CodeItem[], withPriority: boolean) => void;
  setPriority: (itemId: string, priority: number | null) => void;
  fetchRanks: () => Promise<CodeRank[]>;
}

export interface PriorityWrites {
  /** Queue a write; resolves once it has been answered, or dropped behind a failed one. */
  enqueue: (write: PriorityWrite) => Promise<void>;
  /** Re-read every rank from the server, after the queue is empty. */
  sync: () => void;
}

export function createPriorityWrites(store: PriorityWritesStore): PriorityWrites {
  const queue: (PriorityWrite & { settle: () => void })[] = [];
  let enqueued = 0;
  let stale = false;
  let syncing = false;

  // Single-flight: a respace announces every row, and that must not mean one fetch per row.
  async function sync() {
    stale = true;
    if (syncing) return;
    syncing = true;
    while (stale && queue.length === 0) {
      stale = false;
      const enqueuedBefore = enqueued;
      try {
        const ranks = await store.fetchRanks();
        // A click landed while this was in flight, so the answer may predate it.
        if (enqueued !== enqueuedBefore) {
          stale = true;
          continue;
        }
        for (const { item_id, priority } of ranks) store.setPriority(item_id, priority);
      } catch {
        // The ranks on screen stay as they are until the next write, echo or foregrounding
        // asks again; one that asked while this read was failing is honoured by the loop.
      }
    }
    syncing = false;
  }

  async function drain() {
    for (let write = queue[0]; write !== undefined; write = queue[0]) {
      try {
        const rows = await write.send();
        queue.shift();
        store.applyRows(rows, queue.length === 0);
        write.settle();
      } catch {
        // Everything behind the failure was applied on top of it: undo newest first, send none.
        const dropped = queue.splice(0);
        for (let index = dropped.length - 1; index >= 0; index -= 1) {
          for (const { itemId, priority } of dropped[index]?.undo ?? []) {
            store.setPriority(itemId, priority);
          }
        }
        write.onFailure();
        for (const { settle } of dropped) settle();
      }
    }
    void sync();
  }

  return {
    enqueue(write) {
      return new Promise<void>((settle) => {
        enqueued += 1;
        queue.push({ ...write, settle });
        if (queue.length === 1) void drain();
      });
    },
    sync() {
      void sync();
    },
  };
}
