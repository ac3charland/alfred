/**
 * Keeps a tab's optimistic Backlog ranks from being overwritten by older server ones (ALF-250).
 *
 * A re-rank shows on screen at once but reaches the server later, and the server's news of it (a
 * write's reply, a Realtime echo) later still, so a rank arriving from the server may predate what is
 * shown. This sends the writes one at a time in the order the re-ranks were made, and, when told a
 * server rank disagrees with the screen, re-reads the whole ranking once nothing is outstanding.
 */
export interface PrioritySync {
  /** A re-rank is on screen; `key` names the write that has yet to carry it. */
  hold: (key: unknown) => void;
  /** `write` carries `key`'s re-rank: it runs once every re-rank held before it has been written. */
  send: (key: unknown, write: () => Promise<void>) => Promise<void>;
  /** A server rank disagrees with the screen, or a write failed: re-read once everything synced. */
  markStale: () => void;
}

interface Held {
  key: unknown;
  /** Absent until the key is sent; an unsent re-rank holds back every one behind it. */
  run?: () => Promise<void>;
}

/** `reread` fetches the server's ranks and returns the function that puts them on screen. */
export function createPrioritySync(reread: () => Promise<() => void>): PrioritySync {
  const outbox: Held[] = [];
  let writes = 0;
  let holds = 0;
  let stale = false;
  let reading = false;
  let queue: Promise<void> = Promise.resolve();

  // The screen is ahead of the server while any re-rank is unsent or any write unanswered.
  const isAhead = () => outbox.length > 0 || writes > 0;

  async function reconcile(): Promise<void> {
    if (reading) return;
    reading = true;
    while (stale && !isAhead()) {
      stale = false;
      const holdsBefore = holds;
      try {
        const apply = await reread();
        // A re-rank landed while reading, so what was read may predate it: go round again.
        if (holds === holdsBefore) apply();
        else stale = true;
      } catch {
        // Keep what's on screen, and try again after the next write or server rank.
        stale = true;
        break;
      }
    }
    reading = false;
  }

  function drain(): void {
    let run = outbox[0]?.run;
    while (run !== undefined) {
      outbox.shift();
      writes += 1;
      queue = queue.then(run).then(() => {
        writes -= 1;
        void reconcile();
      });
      run = outbox[0]?.run;
    }
  }

  const unsent = (key: unknown) =>
    outbox.findIndex((held) => held.key === key && held.run === undefined);

  return {
    hold(key) {
      holds += 1;
      // A repeated jump supersedes its unsent one, taking the latest click's place in line.
      const index = unsent(key);
      if (index !== -1) outbox.splice(index, 1);
      outbox.push({ key });
      drain();
    },
    send(key, write) {
      return new Promise((resolve, reject) => {
        const index = unsent(key);
        const held = outbox[index] ?? { key };
        if (index === -1) outbox.push(held);
        held.run = () => write().then(resolve, reject);
        drain();
      });
    },
    markStale() {
      stale = true;
      void reconcile();
    },
  };
}
