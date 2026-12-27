import { flushPendingBurst, hasPendingBurst } from '@/lib/hooks/use-move-burst';
import type { CodeStory } from '@/lib/types';

/** How long rank events are left to settle before one re-read. */
const SYNC_DELAY_MS = 200;

/** One server write of an already-applied optimistic re-rank. */
export interface RankWrite {
  /**
   * Send it. `isLatest()` says whether the response's priorities are still current: false while
   * a newer re-rank is applied on screen but not yet on the server.
   */
  send: (isLatest: () => boolean) => Promise<void>;
  /** Reverse the optimistic re-rank. */
  undo: () => void;
  /** Tell the user it failed. */
  onFailure: () => void;
}

interface RankSyncOptions {
  fetchStories: () => Promise<CodeStory[]>;
  applyPriority: (itemId: string, priority: number | null) => void;
}

/**
 * Keeps the Backlog rank in step with the database (ALF-250). A swap means "exchange whatever
 * these two hold NOW", so writes only compose if they arrive one at a time in click order:
 *
 * - `enqueue` sends every re-rank through ONE queue, across rows and control kinds. A failure
 *   also undoes, newest first, everything queued behind it, which was computed on top of it.
 * - `sync` re-reads priorities from the server, and discards the answer if a re-rank happened
 *   meanwhile. `requestSync` schedules
 *   it: when the queue empties, and for a rank event that differs from the screen.
 */
export function createRankSync({ fetchStories, applyPriority }: RankSyncOptions) {
  const queue: RankWrite[] = [];
  let draining: Promise<void> | null = null;
  let revision = 0;
  let latestRead = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const isBusy = () => queue.length > 0 || hasPendingBurst();
  const isLatest = () => queue.length === 1 && !hasPendingBurst();

  async function sync(): Promise<void> {
    if (isBusy()) return;
    const atRevision = revision;
    const read = ++latestRead;
    try {
      const stories = await fetchStories();
      if (read !== latestRead || atRevision !== revision || isBusy()) return;
      for (const story of stories) {
        if (story.item_id !== null) applyPriority(story.item_id, story.priority);
      }
    } catch {
      // A background read: keep what is on screen; the next re-rank reads again.
    }
  }

  async function drain(): Promise<void> {
    for (let write = queue[0]; write !== undefined; write = queue[0]) {
      try {
        await write.send(isLatest);
        queue.shift();
      } catch {
        // A click still debouncing was made on top of this one too: queue it, so it goes with it.
        flushPendingBurst();
        const unsent = queue.splice(0);
        for (let i = unsent.length - 1; i >= 0; i -= 1) unsent[i]?.undo();
        write.onFailure();
      }
    }
    draining = null;
    requestSync();
  }

  /** Re-read shortly; calls close together (a drained queue, then its echo) share one read. */
  function requestSync(): void {
    if (timer !== null) globalThis.clearTimeout(timer);
    timer = globalThis.setTimeout(() => {
      void sync();
    }, SYNC_DELAY_MS);
  }

  return {
    /** Note an optimistic re-rank, so a read already in flight is discarded. */
    touch(): void {
      revision += 1;
    },
    /** Resolves once the queue is empty. */
    enqueue(writes: RankWrite[]): Promise<void> {
      if (writes.length === 0) return Promise.resolve();
      queue.push(...writes);
      draining ??= drain();
      return draining;
    },
    requestSync,
    dispose(): void {
      if (timer !== null) globalThis.clearTimeout(timer);
    },
  };
}
