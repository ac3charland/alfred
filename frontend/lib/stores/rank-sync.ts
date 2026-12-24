/**
 * The server half of every Backlog re-rank (ALF-250). The screen re-ranks at click time and the
 * server catches up later, so while writes are outstanding the two legitimately disagree. This
 * keeps that from showing, or from sticking:
 *
 * - writes go out one at a time, in click order, whichever control's debounce fires first
 *   (two swaps sharing a story don't commute);
 * - no server rank is applied while a write is outstanding — it describes an older screen;
 * - a late realtime echo of one of this tab's own earlier writes is dropped;
 * - a reply the screen didn't predict (the server respaced, or this tab is stale) refetches
 *   every rank, since the reply carries only the rows that write touched.
 */

export type RankWrite<Step> =
  | { kind: 'swap'; step: Step }
  | { kind: 'backlog' | 'project'; ref: string; toTop: boolean };

/** A story a write re-ranked on screen: its rank beforehand, and the one now shown. */
export interface RankTouched {
  itemId: string;
  priority: number | null;
  predicted: number | null;
}

/** A write that failed, and whether later unsent clicks were undone along with it. */
export interface RankFailure<Step> {
  write: RankWrite<Step>;
  undidLater: boolean;
}

interface RankedRow {
  item_id: string;
  priority: number;
}

interface QueuedWrite<Step> {
  write: RankWrite<Step>;
  predicted: Map<string, number | null>;
  released: boolean;
}

// Ranks sit at least 1e-6 apart (0042), and HTTP and realtime may render one differently.
const SAME_RANK = 1e-7;
// Realtime trails a write by far less; past this its echo was lost (a dropped socket).
const ECHO_WAIT_MS = 10_000;

function sameRank(a: number, b: number): boolean {
  return Math.abs(a - b) < SAME_RANK;
}

export function createRankSync<Step, Row extends RankedRow>({
  send,
  fetchRanks,
  onSaved,
  setPriority,
}: {
  send: (write: RankWrite<Step>) => Promise<Row[]>;
  /** Every story's current rank. */
  fetchRanks: () => Promise<RankedRow[]>;
  /** A write landed. Its rows' ranks are held back, so apply everything BUT `priority`. */
  onSaved: (rows: Row[]) => void;
  setPriority: (itemId: string, priority: number | null) => void;
}) {
  let queued: QueuedWrite<Step>[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  /** Ranks on screen before the outstanding writes, for rollback. */
  const before = new Map<string, number | null>();
  /** The newest rank the server has reported for a story while writes were outstanding. */
  const held = new Map<string, number>();
  /** Ranks this tab's writes produced, oldest first, whose realtime echo hasn't arrived. */
  const echoes = new Map<string, { rank: number; at: number }[]>();
  /** Realtime ranks matching no expected echo, since the current request went out. */
  const meanwhile = new Map<string, number[]>();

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

  /**
   * Make a request, then hold the ranks it reports — except one realtime already delivered while
   * it was out: that rank is held (or has since been superseded), and no echo of it is still due.
   */
  async function request<R extends RankedRow>(call: () => Promise<R[]>) {
    meanwhile.clear();
    const rows = await call();
    const news = rows.filter(
      (row) => meanwhile.get(row.item_id)?.some((rank) => sameRank(rank, row.priority)) !== true,
    );
    for (const row of news) held.set(row.item_id, row.priority);
    return { rows, news };
  }

  async function sendWrite({ write, predicted }: QueuedWrite<Step>) {
    const { rows, news } = await request(() => send(write));
    const at = Date.now();
    for (const row of news) {
      echoes.set(row.item_id, [...(echoes.get(row.item_id) ?? []), { rank: row.priority, at }]);
    }
    onSaved(rows);
    const surprised = rows.some((row) => {
      const expected = predicted.get(row.item_id);
      return expected !== undefined && (expected === null || !sameRank(expected, row.priority));
    });
    if (!surprised) return;
    try {
      await request(fetchRanks);
    } catch {
      // The write landed; realtime or the next load brings the other ranks.
    }
  }

  /** Send the released writes; resolves to the failure, if there was one. */
  async function drain(): Promise<RankFailure<Step> | null> {
    // A write stays queued while it is in flight, so `queued` alone says whether any is outstanding.
    for (let next = queued[0]; next?.released === true; next = queued[0]) {
      try {
        await sendWrite(next);
        queued.shift();
      } catch {
        // Whatever is queued behind it was clicked on a screen that included it: drop that too.
        const undidLater = queued.length > 1;
        queued = [];
        settle(true);
        return { write: next.write, undidLater };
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
      const predicted = new Map(touched.map((story) => [story.itemId, story.predicted]));
      // Back-to-back jumps of one story in one scope need only the latest direction.
      const last = queued.at(-1);
      if (
        last?.released === false &&
        last.write.kind !== 'swap' &&
        write.kind === last.write.kind &&
        write.ref === last.write.ref
      ) {
        last.write = write;
        last.predicted = predicted;
      } else {
        queued.push({ write, predicted, released: false });
      }
    },

    /**
     * Send, in order, everything queued up to the newest write that `matches`. Resolves to the
     * failure met while doing so, if any — each one is reported to exactly one caller.
     */
    release(matches: (write: RankWrite<Step>) => boolean): Promise<RankFailure<Step> | null> {
      const newest = queued.map((entry) => matches(entry.write)).lastIndexOf(true);
      for (const entry of queued.slice(0, newest + 1)) entry.released = true;
      const sent = chain.then(drain);
      chain = sent;
      return sent;
    },

    /** Whether a rank delivered by realtime should be applied now. */
    admit(itemId: string, priority: number): boolean {
      const now = Date.now();
      const due = (echoes.get(itemId) ?? []).filter((echo) => now - echo.at < ECHO_WAIT_MS);
      const own = due.findIndex((echo) => sameRank(echo.rank, priority));
      const later = own === -1 ? due : due.slice(own + 1);
      echoes.set(itemId, later);
      if (own === -1) meanwhile.set(itemId, [...(meanwhile.get(itemId) ?? []), priority]);
      else if (later.length > 0) return false;
      if (queued.length === 0) return true;
      held.set(itemId, priority);
      return false;
    },
  };
}
