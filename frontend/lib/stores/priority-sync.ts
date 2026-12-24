import type { CodeItem, CodeStory } from '@/lib/types';

/** One applied-but-not-yet-synced chevron swap — `applyReorderOptimistic`'s return shape. */
export interface ReorderStep {
  ref: string;
  neighbourRef: string;
  aItemId: string;
  bItemId: string;
  aPriorityBefore: number | null;
  bPriorityBefore: number | null;
}

/** One story's rank in a committed reorder burst — `api.reorderCode`'s payload entry. */
export interface ReorderRank {
  ref: string;
  priority: number;
}

/** How long a synced write waits for its own realtime echo before echoes apply unconditionally. */
const ECHO_WINDOW_MS = 5000;

/**
 * A reorder burst's net effect: every story its swaps touched, in first-touched order, with the
 * rank it started on and the rank it ends on — replayed exactly as `applyReorderOptimistic`
 * applied the swaps locally. Fed one click-ordered burst, the end ranks are always a permutation
 * of the start ranks, which is what `reorder_code_priorities` checks. Null when a touched story
 * has no priority (nothing a permutation could be checked against).
 */
export function burstFinalRanks(
  steps: readonly ReorderStep[],
): (ReorderRank & { itemId: string; before: number })[] | null {
  const ranks = new Map<string, { ref: string; before: number | null; priority: number | null }>();
  for (const step of steps) {
    const a = ranks.get(step.aItemId) ?? {
      ref: step.ref,
      before: step.aPriorityBefore,
      priority: step.aPriorityBefore,
    };
    const b = ranks.get(step.bItemId) ?? {
      ref: step.neighbourRef,
      before: step.bPriorityBefore,
      priority: step.bPriorityBefore,
    };
    ranks.set(step.aItemId, { ...a, priority: b.priority });
    ranks.set(step.bItemId, { ...b, priority: a.priority });
  }
  const out: (ReorderRank & { itemId: string; before: number })[] = [];
  for (const [itemId, { ref, before, priority }] of ranks) {
    if (priority === null || before === null) return null;
    out.push({ itemId, ref, before, priority });
  }
  return out;
}

export interface PrioritySyncDeps {
  /** Patch one story in the store. */
  patch: (itemId: string, patch: Partial<CodeStory>) => void;
  /** Project a returned `code_items` row onto its story (the store's `codeItemToStoryPatch`). */
  toPatch: (row: CodeItem) => Partial<CodeStory>;
  /** Commit one burst's final ranks (`api.reorderCode`). */
  sendReorder: (ranks: ReorderRank[]) => Promise<CodeItem[]>;
  /** The trailing-edge debounce before a burst of swaps syncs on its own. */
  delayMs: number;
}

export interface PrioritySync {
  /** Buffer an applied swap; the burst syncs once the clicks settle (or on `flushReorders`). */
  recordSwap: (step: ReorderStep) => void;
  /** Send the buffered burst now. Resolves once every queued sync has settled. */
  flushReorders: () => Promise<void>;
  /**
   * Queue a top/bottom jump's sync behind whatever is in flight. On failure the story goes back
   * to `priorityBefore` (or the server's own later word on it, if one arrived) and toasts.
   */
  commitJump: (
    itemId: string,
    send: () => Promise<CodeItem[]>,
    priorityBefore: number | null,
    failureMessage: string,
  ) => Promise<void>;
  /** Whether a realtime-delivered priority for `itemId` may land in the store. */
  acceptPriority: (itemId: string, priority: number) => boolean;
  /** Set how a failed sync is surfaced (the provider's toast; silent until set). */
  setToast: (toast: (message: string) => void) => void;
  /** Cancel the pending debounce (provider unmount). */
  dispose: () => void;
}

/**
 * The Backlog's priority sync (ALF-250). Every optimistic priority write — a chevron swap or a
 * top/bottom jump — reaches the server through ONE serial queue, and nothing the server reports
 * may overwrite a rank the user has changed since:
 *
 * - **Swaps** buffer in click order (across every row, so interleaved clicks on two rows still
 *   form one consistent burst) and sync as ONE `reorder_code_priorities` write of their final
 *   ranks — never a replay of the swaps, whose intermediate ranks echoed back and dragged the row
 *   up the list it had left. A burst that cancels out sends nothing.
 * - **Unsynced stories hold their local rank.** While a story has a swap or jump not yet synced,
 *   a server priority for it (response or realtime) is held back rather than applied; a failure
 *   rolls the swaps back and then applies whatever the server said meanwhile.
 * - **Late echoes are dropped.** After a sync, a story waits for the echo of the rank it synced;
 *   any older echo arriving first is of an earlier write and is ignored.
 * - **A failed burst rolls back every swap not yet synced** — newest first, including clicks
 *   still buffered — because each was applied on top of the one that failed.
 */
export function createPrioritySync(deps: PrioritySyncDeps): PrioritySync {
  let buffer: ReorderStep[] = [];
  let live: ReorderStep[] = [];
  let epoch = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const jobs: (() => Promise<void>)[] = [];
  let draining: Promise<void> | null = null;
  const jumpsInFlight = new Map<string, number>();
  const held = new Map<string, number>();
  const awaitingEcho = new Map<string, { priority: number; until: number }>();
  let toast: ((message: string) => void) | undefined;

  function isUnsynced(itemId: string): boolean {
    return (
      (jumpsInFlight.get(itemId) ?? 0) > 0 ||
      live.some((step) => step.aItemId === itemId || step.bItemId === itemId)
    );
  }

  /** Run `job` after every job queued before it; an idle queue starts it straight away. */
  function enqueue(job: () => Promise<void>): Promise<void> {
    jobs.push(job);
    draining ??= (async () => {
      for (let next = jobs.shift(); next !== undefined; next = jobs.shift()) await next();
      draining = null;
    })();
    return draining;
  }

  function clearTimer() {
    if (timer !== null) globalThis.clearTimeout(timer);
    timer = null;
  }

  /** Land what the server returned, then each settled story's held-back server word. */
  function settle(itemIds: Iterable<string>, rows: CodeItem[]) {
    for (const row of rows) {
      const patch = deps.toPatch(row);
      if (isUnsynced(row.item_id)) {
        held.set(row.item_id, row.priority);
        delete patch.priority;
      } else {
        held.delete(row.item_id);
        awaitingEcho.set(row.item_id, {
          priority: row.priority,
          until: Date.now() + ECHO_WINDOW_MS,
        });
      }
      deps.patch(row.item_id, patch);
    }
    const returned = new Set(rows.map((row) => row.item_id));
    for (const itemId of itemIds) {
      const priority = held.get(itemId);
      if (returned.has(itemId) || priority === undefined || isUnsynced(itemId)) continue;
      held.delete(itemId);
      deps.patch(itemId, { priority });
    }
  }

  function rollbackSwaps() {
    epoch += 1;
    clearTimer();
    const undone = live;
    buffer = [];
    live = [];
    const touched = new Set<string>();
    for (let i = undone.length - 1; i >= 0; i -= 1) {
      const step = undone[i];
      if (step === undefined) continue;
      deps.patch(step.aItemId, { priority: step.aPriorityBefore });
      deps.patch(step.bItemId, { priority: step.bPriorityBefore });
      touched.add(step.aItemId).add(step.bItemId);
    }
    settle(touched, []);
  }

  async function sendBurst(steps: ReorderStep[], sentEpoch: number): Promise<void> {
    // A failure before this burst's turn already rolled it back.
    if (sentEpoch !== epoch) return;
    const ranks = burstFinalRanks(steps);
    const done = () => {
      live = live.filter((step) => !steps.includes(step));
    };
    if (ranks?.every((rank) => rank.priority === rank.before)) {
      done();
      settle(
        ranks.map((rank) => rank.itemId),
        [],
      );
      return;
    }
    try {
      if (ranks === null) throw new Error('A reordered story has no priority');
      const rows = await deps.sendReorder(ranks.map(({ ref, priority }) => ({ ref, priority })));
      done();
      settle(
        ranks.map((rank) => rank.itemId),
        rows,
      );
    } catch {
      rollbackSwaps();
      toast?.("Couldn't reorder story");
    }
  }

  function flushReorders(): Promise<void> {
    clearTimer();
    if (buffer.length === 0) return draining ?? Promise.resolve();
    const steps = buffer;
    const sentEpoch = epoch;
    buffer = [];
    return enqueue(() => sendBurst(steps, sentEpoch));
  }

  return {
    recordSwap(step) {
      buffer.push(step);
      live.push(step);
      clearTimer();
      timer = globalThis.setTimeout(() => {
        timer = null;
        void flushReorders();
      }, deps.delayMs);
    },
    flushReorders,
    commitJump(itemId, send, priorityBefore, failureMessage) {
      jumpsInFlight.set(itemId, (jumpsInFlight.get(itemId) ?? 0) + 1);
      const done = () => {
        const left = (jumpsInFlight.get(itemId) ?? 1) - 1;
        if (left > 0) jumpsInFlight.set(itemId, left);
        else jumpsInFlight.delete(itemId);
      };
      return enqueue(async () => {
        try {
          const rows = await send();
          done();
          settle([itemId], rows);
        } catch {
          done();
          deps.patch(itemId, { priority: priorityBefore });
          settle([itemId], []);
          toast?.(failureMessage);
        }
      });
    },
    acceptPriority(itemId, priority) {
      const wait = awaitingEcho.get(itemId);
      if (wait !== undefined) {
        // An echo older than the write we last synced for this story: drop it.
        if (Date.now() <= wait.until && priority !== wait.priority) return false;
        awaitingEcho.delete(itemId);
      }
      if (isUnsynced(itemId)) {
        held.set(itemId, priority);
        return false;
      }
      return true;
    },
    setToast(next) {
      toast = next;
    },
    dispose: clearTimer,
  };
}
