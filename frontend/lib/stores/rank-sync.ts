/**
 * The server half of every Backlog re-rank (ALF-250). The screen re-ranks at click time and the
 * server catches up later, so while writes are outstanding the two legitimately disagree. This
 * keeps that from showing, or from sticking:
 *
 * - writes go out one at a time, in click order, whichever control's debounce fires first
 *   (two swaps sharing a story don't commute);
 * - no server rank is applied while a write is outstanding — it describes an older screen;
 * - a late realtime echo of one of this tab's own earlier writes is dropped.
 */

export type RankWrite<Step> =
  | { kind: 'swap'; step: Step }
  | { kind: 'backlog' | 'project'; ref: string; toTop: boolean };

/** A story a write re-ranked on screen, with the rank it showed beforehand. */
export interface RankTouched {
  itemId: string;
  priority: number | null;
}

interface RankedRow {
  item_id: string;
  priority: number;
}

// Ranks sit at least 1e-6 apart (0042), and HTTP and realtime may render one differently.
const SAME_RANK = 1e-7;

export function createRankSync<Step, Row extends RankedRow>({
  send,
  onSaved,
  setPriority,
}: {
  send: (write: RankWrite<Step>) => Promise<Row[]>;
  /** A write landed. Its rows' ranks are held back, so apply everything BUT `priority`. */
  onSaved: (rows: Row[]) => void;
  setPriority: (itemId: string, priority: number | null) => void;
}) {
  let queued: { write: RankWrite<Step>; released: boolean }[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  /** Ranks on screen before the outstanding writes, for rollback. */
  const before = new Map<string, number | null>();
  /** The newest rank the server has reported for a story while writes were outstanding. */
  const held = new Map<string, number>();
  /** Ranks this tab's writes produced, oldest first, whose realtime echo hasn't arrived. */
  const echoes = new Map<string, number[]>();

  /** Nothing is outstanding: show what the server said, and on failure undo what it never got. */
  function settle(failed: boolean) {
    if (failed) {
      for (const [itemId, priority] of before) {
        if (!held.has(itemId)) setPriority(itemId, priority);
      }
    }
    for (const [itemId, priority] of held) setPriority(itemId, priority);
    before.clear();
    held.clear();
  }

  /** Send the released writes; resolves to the one that failed, if one did. */
  async function drain(): Promise<RankWrite<Step> | null> {
    // A write stays queued while it is in flight, so `queued` alone says whether any is outstanding.
    for (let next = queued[0]; next?.released === true; next = queued[0]) {
      try {
        const rows = await send(next.write);
        for (const row of rows) {
          held.set(row.item_id, row.priority);
          echoes.set(row.item_id, [...(echoes.get(row.item_id) ?? []), row.priority]);
        }
        onSaved(rows);
        queued.shift();
      } catch {
        // Everything queued behind it was computed on top of it, so none of that is sent either.
        queued = [];
        settle(true);
        return next.write;
      }
    }
    if (queued.length === 0) settle(false);
    return null;
  }

  return {
    /** Record a re-rank already made on screen. */
    queue(write: RankWrite<Step>, touched: RankTouched[]) {
      for (const { itemId, priority } of touched) {
        if (!before.has(itemId)) before.set(itemId, priority);
      }
      // Back-to-back jumps of one story in one scope need only the latest direction.
      const last = queued.at(-1);
      if (
        last?.released === false &&
        last.write.kind !== 'swap' &&
        write.kind === last.write.kind &&
        write.ref === last.write.ref
      ) {
        last.write = write;
      } else {
        queued.push({ write, released: false });
      }
    },

    /**
     * Send, in order, everything queued up to the newest write that `matches`. Resolves to the
     * write that failed while doing so, if any — each failure is reported to exactly one caller.
     */
    release(matches: (write: RankWrite<Step>) => boolean): Promise<RankWrite<Step> | null> {
      const newest = queued.map((entry) => matches(entry.write)).lastIndexOf(true);
      for (const entry of queued.slice(0, newest + 1)) entry.released = true;
      const sent = chain.then(drain);
      chain = sent;
      return sent;
    },

    /** Whether a rank delivered by realtime should be applied now. */
    admit(itemId: string, priority: number): boolean {
      const pending = echoes.get(itemId) ?? [];
      const own = pending.findIndex((rank) => Math.abs(rank - priority) < SAME_RANK);
      if (own !== -1) {
        pending.splice(0, own + 1);
        if (pending.length > 0) return false;
      }
      if (queued.length === 0) return true;
      held.set(itemId, priority);
      return false;
    },
  };
}
