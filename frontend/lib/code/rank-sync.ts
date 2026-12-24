/**
 * How long a realtime echo of this tab's own rank write stays owed. Echoes land well inside a
 * second; the expiry only stops a dropped realtime connection from leaving debts behind that
 * would swallow a later write from another tab.
 */
export const RANK_ECHO_TTL_MS = 10_000;

/**
 * The bookkeeping that keeps the Backlog's optimistic re-ranks from being overwritten by the
 * server's account of an EARLIER one (ALF-250). A chevron or jump re-ranks a story locally at
 * once and syncs later, so two kinds of server data can arrive that are true but out of date:
 *
 * - the answer to an earlier step of a burst, while later clicks are already applied — a
 *   **hold** per applied re-rank keeps the story's rank local until its last one is answered;
 * - the realtime echo of this tab's own write, which also replays every intermediate UPDATE (the
 *   swap parks a story one rank above the whole list on its way past) — an **owed echo** per
 *   UPDATE the write makes is consumed, rank and all, when it arrives.
 *
 * Anything neither held nor owed (another tab, the Worker, a respace) still applies.
 */
export interface RankSync {
  /** A local re-rank of `itemId` has been applied; `burst` tags a jump whose clicks coalesce. */
  hold: (itemId: string, burst?: string) => void;
  /** Hand over the holds a coalescing `burst` placed on `itemId`, for its one commit to release. */
  takeBurst: (burst: string, itemId: string) => number;
  /** The server answered (or refused) `count` re-ranks of `itemId`; true while others remain. */
  release: (itemId: string, count?: number) => boolean;
  /** True while a local re-rank of `itemId` waits on the server. */
  isHeld: (itemId: string) => boolean;
  /** A write about to be sent will broadcast `count` UPDATEs of `itemId`. */
  expectEchoes: (itemId: string, count: number) => void;
  /** A write failed (its transaction rolled back), so its `count` UPDATEs will never arrive. */
  forgetEchoes: (itemId: string, count: number) => void;
  /** A realtime UPDATE of `itemId` arrived: true (and consumed) when it is an owed echo. */
  takeEcho: (itemId: string) => boolean;
}

export function createRankSync(now: () => number = Date.now): RankSync {
  const holds = new Map<string, number>();
  const bursts = new Map<string, number>();
  const echoes = new Map<string, number[]>();

  const liveEchoes = (itemId: string) =>
    (echoes.get(itemId) ?? []).filter((deadline) => deadline > now());

  return {
    hold(itemId, burst) {
      holds.set(itemId, (holds.get(itemId) ?? 0) + 1);
      if (burst !== undefined) {
        const key = `${burst}:${itemId}`;
        bursts.set(key, (bursts.get(key) ?? 0) + 1);
      }
    },
    takeBurst(burst, itemId) {
      const key = `${burst}:${itemId}`;
      const count = bursts.get(key) ?? 0;
      bursts.delete(key);
      return count;
    },
    release(itemId, count = 1) {
      const left = Math.max(0, (holds.get(itemId) ?? 0) - count);
      if (left === 0) holds.delete(itemId);
      else holds.set(itemId, left);
      return left > 0;
    },
    isHeld: (itemId) => (holds.get(itemId) ?? 0) > 0,
    expectEchoes(itemId, count) {
      const deadline = now() + RANK_ECHO_TTL_MS;
      echoes.set(itemId, [...liveEchoes(itemId), ...Array.from({ length: count }, () => deadline)]);
    },
    forgetEchoes(itemId, count) {
      echoes.set(itemId, liveEchoes(itemId).slice(count));
    },
    takeEcho(itemId) {
      const [owed, ...rest] = liveEchoes(itemId);
      echoes.set(itemId, rest);
      return owed !== undefined;
    },
  };
}
