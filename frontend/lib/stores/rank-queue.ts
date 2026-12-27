import type { CodeItem } from '@/lib/types';

/** One priority write the owner has already seen applied on screen. */
export interface RankWrite {
  send: () => Promise<CodeItem[]>;
  /** Puts back what the optimistic apply replaced. */
  undo: () => void;
  failureMessage: string;
  /**
   * A write still waiting its turn is replaced by a newer one with the same key. Only for writes
   * whose latest call decides the outcome on its own (a jump to an extreme).
   */
  replaces?: string;
}

/**
 * The one path every Backlog rank write takes to the server, and the one judge of which server
 * priority may reach the screen (ALF-250).
 *
 * - Writes are sent **one at a time, in click order**: a swap exchanges whatever ranks the server
 *   holds, so two sent out of order (or overlapping) leave it disagreeing with the screen.
 * - While any write is outstanding the screen is **ahead** of the server, so incoming ranks
 *   (responses and realtime echoes alike) are held and applied once the queue drains.
 * - A rank with a lower `priority_version` than one already received for that story is dropped —
 *   a late echo must not undo a newer write.
 * - A failed write takes every write queued behind it down too (each was made on top of it).
 */
export function createRankQueue({
  applyRow,
  applyPriority,
  onFailure,
}: {
  /** Apply a response row's non-priority columns. */
  applyRow: (row: CodeItem) => void;
  applyPriority: (itemId: string, priority: number) => void;
  onFailure: (message: string) => void;
}) {
  const latest = new Map<string, { priority: number; version: number }>();
  const held = new Set<string>();
  let waiting: RankWrite[] = [];
  let busy = false;

  /** Offer a server row's rank — from a write's response or a realtime UPDATE. */
  function receive(row: CodeItem): void {
    const version = row.priority_version;
    const seen = latest.get(row.item_id);
    if (seen !== undefined && version < seen.version) return;
    latest.set(row.item_id, { priority: row.priority, version });
    if (busy) held.add(row.item_id);
    else applyPriority(row.item_id, row.priority);
  }

  async function drain(): Promise<void> {
    busy = true;
    for (let write = waiting.shift(); write !== undefined; write = waiting.shift()) {
      try {
        const rows = await write.send();
        for (const row of rows) {
          applyRow(row);
          receive(row);
        }
      } catch {
        // Newest first, so each undo cancels exactly its own apply.
        for (let i = waiting.length - 1; i >= 0; i -= 1) waiting[i]?.undo();
        write.undo();
        waiting = [];
        onFailure(write.failureMessage);
      }
    }
    busy = false;
    for (const itemId of held) {
      const rank = latest.get(itemId);
      if (rank !== undefined) applyPriority(itemId, rank.priority);
    }
    held.clear();
  }

  function enqueue(write: RankWrite): void {
    const tail = waiting.at(-1);
    if (tail !== undefined && write.replaces !== undefined && tail.replaces === write.replaces) {
      // Keep the older undo: it restores the rank from before the whole run of clicks.
      waiting[waiting.length - 1] = { ...write, undo: tail.undo };
    } else {
      waiting.push(write);
    }
    if (!busy) void drain();
  }

  return { enqueue, receive };
}
