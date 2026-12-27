/**
 * The one queue every Backlog rank write goes through (ALF-250).
 *
 * A rank write is relative — a swap or a jump is computed over whatever the writes before it left
 * behind — so writes go out ONE at a time, in the order they were clicked. And the screen already
 * shows every queued click, so anything the server says in the meantime (a reply, or the Realtime
 * echo of an earlier write) describes an older order: it is held until the queue drains, then
 * painted in one go.
 */

/** One story's rank. */
export interface RankChange {
  itemId: string;
  priority: number | null;
}

export interface RankWrite {
  /** The server call; resolves with the rows it re-ranked. */
  send: () => Promise<readonly { item_id: string; priority: number }[]>;
  /** The ranks the optimistic change overwrote — restored if the write fails. */
  before: readonly RankChange[];
  onError: () => void;
}

export interface RankWriteQueue {
  push: (write: RankWrite) => void;
  /**
   * Offer a rank the server broadcast. `true` means the queue has taken it (writes are
   * outstanding) and the caller must not paint it.
   */
  hold: (itemId: string, priority: number) => boolean;
}

export function createRankWriteQueue(paint: (change: RankChange) => void): RankWriteQueue {
  const queue: RankWrite[] = [];
  // The latest server rank per story, in arrival order.
  const held = new Map<string, number>();

  async function drain(): Promise<void> {
    let write = queue[0];
    while (write !== undefined) {
      try {
        for (const row of await write.send()) held.set(row.item_id, row.priority);
        queue.shift();
      } catch {
        // The writes behind this one were computed over it, so none of them is sent. Undo newest
        // first, so each restore lands on exactly the state its own change was made from.
        while (queue.length > 0) {
          for (const change of queue.pop()?.before ?? []) paint(change);
        }
        write.onError();
      }
      write = queue[0];
    }
    for (const [itemId, priority] of held) paint({ itemId, priority });
    held.clear();
  }

  return {
    push(write) {
      queue.push(write);
      // A longer queue already has a drain running.
      if (queue.length === 1) void drain();
    },
    hold(itemId, priority) {
      if (queue.length === 0) return false;
      held.set(itemId, priority);
      return true;
    },
  };
}
