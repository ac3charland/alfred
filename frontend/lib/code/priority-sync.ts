/**
 * Keeps a tab's optimistic Backlog ranks from being overwritten by older server ones (ALF-250).
 *
 * A re-rank shows on screen at once but reaches the server later, so between the two every rank the
 * server sends (a write's reply, a Realtime echo) may predate the latest click. This tracks that
 * window, sends the writes one at a time so the server applies them in order, and re-reads the ranks
 * afterwards if anything from the server had to be set aside.
 */
export interface PrioritySync {
  /** A re-rank is on screen; `key` stands for the write that has yet to carry it. */
  hold: (key: unknown) => void;
  /** Run the write carrying `keys` once every earlier write has settled. */
  send: (keys: readonly unknown[], write: () => Promise<void>) => Promise<void>;
  /**
   * True while the screen is ahead of the server: an unsent re-rank, or more than `ownWrites`
   * writes unanswered (a write asking about its own reply passes 1).
   */
  isAhead: (ownWrites?: number) => boolean;
  /** A server rank was set aside, or a write failed: re-read once everything has synced. */
  markStale: () => void;
}

/** `reread` fetches the server's ranks and returns the function that puts them on screen. */
export function createPrioritySync(reread: () => Promise<() => void>): PrioritySync {
  const held = new Set<unknown>();
  let writes = 0;
  let holds = 0;
  let stale = false;
  let queue: Promise<void> = Promise.resolve();

  const isAhead = (ownWrites = 0) => held.size > 0 || writes > ownWrites;

  async function reconcile(): Promise<void> {
    while (stale && !isAhead()) {
      stale = false;
      const holdsBefore = holds;
      try {
        const apply = await reread();
        // A click landed while reading, so what was read may predate it: go round again.
        if (holds === holdsBefore) apply();
        else stale = true;
      } catch {
        // Keep what's on screen; the next reload reads the truth.
        return;
      }
    }
  }

  return {
    hold(key) {
      holds += 1;
      held.add(key);
    },
    send(keys, write) {
      for (const key of keys) held.delete(key);
      writes += 1;
      const sent = queue.then(write);
      const settle = () => {
        writes -= 1;
        void reconcile();
      };
      queue = sent.then(settle, settle);
      return sent;
    },
    isAhead,
    markStale() {
      stale = true;
    },
  };
}
