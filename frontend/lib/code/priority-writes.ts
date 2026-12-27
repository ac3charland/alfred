import type { CodeItem } from '@/lib/types';

/** How long a top/bottom jump waits, so a burst of them costs one request. */
export const JUMP_SYNC_DEBOUNCE_MS = 200;
/** How long one request may hold up every write behind it before it counts as failed. */
export const WRITE_TIMEOUT_MS = 15_000;
/** How long an echo is expected for; after this a matching rank is somebody else's write. */
export const ECHO_TTL_MS = 10_000;

/** One re-rank that is already on screen and still has to reach the server. */
export interface PriorityWrite {
  /** The priorities it replaced on screen, in the order it replaced them (for rollback). */
  replaced: { itemId: string; priority: number | null }[];
  /** Run the RPC and return the rows it wrote. */
  send: () => Promise<CodeItem[]>;
  /** Tell the owner this write, and everything queued behind it, was undone. */
  onFailure: () => void;
}

export interface PriorityWriteQueue {
  /** Queue a neighbour swap. Swaps are relative, so every one is sent. */
  swap: (write: PriorityWrite) => void;
  /**
   * Queue a top/bottom jump. Jumps are absolute, so repeats with the same `key` inside the
   * debounce window replace each other and only the last is sent.
   */
  jump: (key: string, write: PriorityWrite) => void;
  /** Offer a realtime row's priority; true when the caller should show it now. */
  accept: (itemId: string, priority: number) => boolean;
}

/** `request`, or a rejection once it has been unanswered for {@link WRITE_TIMEOUT_MS}. */
async function withTimeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = globalThis.setTimeout(() => {
      reject(new Error('priority write timed out'));
    }, WRITE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([request, expiry]);
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * The single path every code-story priority write takes (ALF-250). Story ranks are one shared
 * ordering, so writes made from different rows are not independent:
 *
 * - **One request at a time, in click order.** Swaps do not commute; two in flight can land in
 *   either order.
 * - **The screen leads while anything is unsent.** A response (or realtime echo) describes the
 *   ranking as of an EARLIER click, so showing it would move rows back under the owner's pointer
 *   and re-aim the next click. Server ranks are held and shown once the queue is empty.
 * - **A late echo of this tab's own earlier write is dropped**, even after the queue is empty.
 *   Only an echo still outstanding counts: one that beat its response, or is older than
 *   {@link ECHO_TTL_MS}, is not waited for, so a matching rank later is somebody else's write.
 * - **A failure (or {@link WRITE_TIMEOUT_MS} of silence) undoes that write and every one built
 *   on top of it.**
 *
 * It lives in the store, not in a row, so a row leaving the list cannot drop a pending write.
 */
export function createPriorityWriteQueue(
  show: (itemId: string, priority: number | null) => void,
): PriorityWriteQueue {
  const queue: PriorityWrite[] = [];
  let sending = false;
  let waiting:
    | { key: string; write: PriorityWrite; timer: ReturnType<typeof setTimeout> }
    | undefined;
  /** The latest server rank per story, not yet shown. */
  const held = new Map<string, number>();
  /** Per story, the ranks the server returned whose realtime echo has not arrived, oldest first. */
  const echoes = new Map<string, { rank: number; since: number }[]>();
  /** Per story, the ranks realtime delivered while the current request was unanswered. */
  const arrived = new Map<string, number[]>();

  const isBusy = () => sending || queue.length > 0 || waiting !== undefined;

  const takeWaiting = (): PriorityWrite | undefined => {
    if (waiting === undefined) return undefined;
    const { write, timer } = waiting;
    globalThis.clearTimeout(timer);
    waiting = undefined;
    return write;
  };

  const rollBack = (failed: PriorityWrite) => {
    const unsent = takeWaiting();
    const undone = [failed, ...queue.splice(0), ...(unsent === undefined ? [] : [unsent])];
    // Newest first, so a story touched twice lands on what it held before the failed write.
    for (let write = undone.pop(); write !== undefined; write = undone.pop()) {
      for (const { itemId, priority } of write.replaced) show(itemId, priority);
    }
    failed.onFailure();
  };

  const drain = async () => {
    if (sending) return;
    sending = true;
    for (let write = queue.shift(); write !== undefined; write = queue.shift()) {
      arrived.clear();
      try {
        for (const row of await withTimeout(write.send())) {
          // Realtime beat the response: `held` already has this write, or something newer, and
          // no echo of it (or of anything before it) is still to come.
          if (arrived.get(row.item_id)?.includes(row.priority) === true) {
            echoes.delete(row.item_id);
            continue;
          }
          held.set(row.item_id, row.priority);
          const expected = echoes.get(row.item_id) ?? [];
          echoes.set(row.item_id, [...expected, { rank: row.priority, since: Date.now() }]);
        }
      } catch {
        rollBack(write);
      }
    }
    sending = false;
    if (isBusy()) return;
    for (const [itemId, priority] of held) show(itemId, priority);
    held.clear();
  };

  /** Move the debouncing jump (if any) into the queue, so nothing overtakes it. */
  const flushWaiting = () => {
    const write = takeWaiting();
    if (write === undefined) return;
    queue.push(write);
    void drain();
  };

  return {
    swap(write) {
      flushWaiting();
      queue.push(write);
      void drain();
    },
    jump(key, write) {
      // A repeat keeps what the FIRST click replaced: that is what the server still holds.
      let replaced = write.replaced;
      if (waiting?.key === key) replaced = takeWaiting()?.replaced ?? replaced;
      else flushWaiting();
      waiting = {
        key,
        write: { ...write, replaced },
        timer: globalThis.setTimeout(flushWaiting, JUMP_SYNC_DEBOUNCE_MS),
      };
    },
    accept(itemId, priority) {
      const expected = (echoes.get(itemId) ?? []).filter(
        (echo) => Date.now() - echo.since < ECHO_TTL_MS,
      );
      const index = expected.findIndex((echo) => echo.rank === priority);
      echoes.set(itemId, index === -1 ? expected : expected.slice(index + 1));
      if (index === -1) {
        if (sending) arrived.set(itemId, [...(arrived.get(itemId) ?? []), priority]);
      } else if (index < expected.length - 1) {
        // Something newer was returned after this one: a stale echo of our own write.
        return false;
      }
      if (!isBusy()) return true;
      held.set(itemId, priority);
      return false;
    },
  };
}
