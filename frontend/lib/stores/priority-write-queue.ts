/**
 * The one queue every Backlog rank write goes through (ALF-250), and the one place ranks come back
 * from the server.
 *
 * A rank write is relative — a swap or a jump is computed over whatever the writes before it left
 * behind — so writes go out ONE at a time, in the order they were clicked. Nothing the server says
 * piecemeal is painted: a reply names only the rows it wrote (a respace moves every row), and a
 * Realtime echo can arrive long after a newer write has superseded it. Both only mean "ranks
 * moved", and the queue answers by re-reading all of them once no write is outstanding.
 */

/** One story's rank. */
export interface RankChange {
  itemId: string;
  priority: number | null;
}

export interface RankWrite {
  /** The server call. */
  send: () => Promise<unknown>;
  /** The ranks the optimistic change overwrote — restored if the write fails. */
  before: readonly RankChange[];
  onError: () => void;
}

export interface RankWriteQueue {
  push: (write: RankWrite) => void;
  /** Ranks moved on the server: re-read them as soon as no write is outstanding. */
  resync: () => void;
}

export function createRankWriteQueue({
  read,
  paint,
}: {
  read: () => Promise<readonly RankChange[]>;
  paint: (change: RankChange) => void;
}): RankWriteQueue {
  const queue: RankWrite[] = [];
  let pushes = 0;
  let wanted = false;
  let reading = false;

  async function readBack(): Promise<void> {
    if (reading) return;
    reading = true;
    while (wanted && queue.length === 0) {
      wanted = false;
      const asOf = pushes;
      try {
        const ranks = await read();
        // A write made since this read went out is on screen but may be missing from it; that
        // write's own drain asks again.
        if (pushes === asOf) for (const change of ranks) paint(change);
      } catch {
        // Keep what is on screen; the next write or broadcast asks again.
      }
    }
    reading = false;
  }

  function resync(): void {
    wanted = true;
    void readBack();
  }

  async function drain(): Promise<void> {
    let write = queue[0];
    while (write !== undefined) {
      try {
        await write.send();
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
    resync();
  }

  return {
    push(write) {
      pushes += 1;
      queue.push(write);
      // A longer queue already has a drain running.
      if (queue.length === 1) void drain();
    },
    resync,
  };
}
