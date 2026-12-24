/**
 * Keeps the code store's Backlog `priority` in step with the server (ALF-250).
 *
 * A re-rank is applied on screen at once and computed against what is on screen, so the server has
 * to receive the writes in that same order, one at a time: a swap exchanges whatever two ranks the
 * rows hold when it runs. And while writes are outstanding the server is BEHIND the screen, so any
 * priority it reports then (a write's own response, a realtime echo) is a position the user has
 * already moved past. Priority is therefore read back only when the queue is idle.
 */

/**
 * How long a write or a read may go unanswered before it is given up. The queue is shared by every
 * row, so a request that hangs would otherwise hold back every re-rank after it, silently.
 */
export const SERVER_TIMEOUT_MS = 15_000;

async function withTimeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('The server did not answer'));
    }, SERVER_TIMEOUT_MS);
  });
  try {
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** A story's rank as the server reports it. */
export interface PriorityRow {
  item_id: string | null;
  priority: number | null;
}

/** One optimistically-applied re-rank still to be saved. */
export interface PriorityWrite {
  /** Consecutive UNSENT writes sharing a key collapse into the newest (a re-clicked jump). */
  collapseKey?: string;
  send: () => Promise<unknown>;
  /** Put the screen back to how it was before this write was applied. */
  undo: () => void;
  /** Tell the user it was not saved. */
  onFailure: () => void;
}

export interface PrioritySync {
  /** Save `write` after everything already queued. */
  enqueue: (write: PriorityWrite) => void;
  /** Re-read every rank from the server — once the queue is idle. */
  refresh: () => Promise<void>;
  /**
   * For a caller already fetching the stories: call BEFORE the fetch, then hand the rows to the
   * returned function, which applies their ranks unless a re-rank has overtaken them.
   */
  beginRead: () => (rows: PriorityRow[]) => void;
}

export function createPrioritySync({
  fetchRows,
  applyRows,
}: {
  fetchRows: () => Promise<PriorityRow[]>;
  applyRows: (rows: PriorityRow[]) => void;
}): PrioritySync {
  const queue: PriorityWrite[] = [];
  let sending = false;
  let refreshing = false;
  let refreshWanted = false;
  // Counts every write queued and re-read asked for, so a borrowed read can tell it is old.
  let changes = 0;
  // A read is stale if a write started, or another refresh was asked for, while it was in flight.
  const overtaken = () => refreshWanted || sending;

  async function refresh(): Promise<void> {
    changes += 1;
    refreshWanted = true;
    if (refreshing) return;
    refreshing = true;
    // While sending, `drain` asks again once it is done.
    while (refreshWanted && !sending) {
      refreshWanted = false;
      try {
        const rows = await withTimeout(fetchRows());
        if (!overtaken()) applyRows(rows);
      } catch {
        // Silent: the screen keeps what it has, and the next write or echo asks again.
      }
    }
    refreshing = false;
  }

  async function drain(): Promise<void> {
    sending = true;
    for (let write = queue.shift(); write !== undefined; write = queue.shift()) {
      try {
        await withTimeout(write.send());
      } catch {
        // Everything queued behind the failure was computed on top of it: undo them all, newest
        // first, so each undo cancels exactly its own change.
        const abandoned = [write, ...queue.splice(0)];
        for (let index = abandoned.length - 1; index >= 0; index -= 1) abandoned[index]?.undo();
        write.onFailure();
      }
    }
    sending = false;
    await refresh();
  }

  return {
    enqueue(write) {
      changes += 1;
      const last = queue.at(-1);
      if (write.collapseKey !== undefined && last?.collapseKey === write.collapseKey) {
        // The older undo reaches back past both clicks.
        queue[queue.length - 1] = { ...write, undo: last.undo };
      } else {
        queue.push(write);
      }
      if (!sending) void drain();
    },
    refresh,
    beginRead() {
      const startedAt = changes;
      return (rows) => {
        if (changes === startedAt && !sending) applyRows(rows);
      };
    },
  };
}
