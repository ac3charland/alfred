'use client';

import * as React from 'react';

/** A priority nudge re-ranks on screen instantly; only the network sync waits this long. */
export const MOVE_SYNC_DEBOUNCE_MS = 200;

/** What an optimistic jump hands back: the priority a failed commit rolls the story back to. */
export interface MoveApplied {
  priorityBefore: number | null;
}

/**
 * Sends the one burst still waiting out its debounce, app-wide. There is only ever one: another
 * control's click sends it first, so the server receives re-ranks in the order they were made.
 */
let pendingBurst: (() => void) | null = null;

/** True while a re-rank is on screen but its debounce has not yet sent it. */
export function hasPendingBurst(): boolean {
  return pendingBurst !== null;
}

/** Send the waiting burst now, if there is one. */
export function flushPendingBurst(): void {
  pendingBurst?.();
}

/**
 * The debounce behind every priority control. Call `claim` BEFORE applying a click and `schedule`
 * after it. `send` runs once the clicks settle — or sooner, when another control claims the turn
 * or this one unmounts, so a click is never reordered or dropped (ALF-250).
 */
export function useRankDebounce(send: () => void): { claim: () => void; schedule: () => void } {
  const sendRef = React.useRef(send);
  React.useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = React.useCallback(function flushBurst() {
    if (timeoutRef.current === null) return;
    globalThis.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    if (pendingBurst === flushBurst) pendingBurst = null;
    sendRef.current();
  }, []);

  React.useEffect(() => flush, [flush]);

  return {
    claim() {
      if (pendingBurst !== flush) flushPendingBurst();
    },
    schedule() {
      if (timeoutRef.current !== null) globalThis.clearTimeout(timeoutRef.current);
      timeoutRef.current = globalThis.setTimeout(flush, MOVE_SYNC_DEBOUNCE_MS);
      pendingBurst = flush;
    },
  };
}

/**
 * The instant-apply + debounced-commit pattern shared by every top/bottom priority jump — the
 * Backlog row's chevron pairs and the story detail modal's priority controls: every click
 * re-ranks the story on screen immediately, but only ONE network call — the LATEST click's
 * direction, rolling back to the burst's ORIGINAL prior priority on failure — goes out once the
 * clicks settle. A jump is idempotent in its direction, so (unlike the neighbour-swap reorder)
 * it never needs to replay earlier clicks in the burst.
 *
 * Returns a `(toTop: boolean) => void`, inert while `storyRef` is null (the view row type is
 * all-nullable).
 */
export function useMoveBurst(
  storyRef: string | null,
  apply: (ref: string, toTop: boolean) => MoveApplied | null,
  commit: (ref: string, toTop: boolean, priorityBefore: number | null) => Promise<void>,
): (toTop: boolean) => void {
  const burstRef = React.useRef<{ toTop: boolean; priorityBefore: number | null } | null>(null);

  const { claim, schedule } = useRankDebounce(() => {
    const burst = burstRef.current;
    burstRef.current = null;
    if (burst !== null && storyRef !== null)
      void commit(storyRef, burst.toTop, burst.priorityBefore);
  });

  return (toTop: boolean) => {
    if (storyRef === null) return;
    claim();
    const applied = apply(storyRef, toTop);
    if (applied !== null) {
      // Keep the FIRST click's prior priority for the whole burst — later clicks never reach
      // the server, so that original is what a failed commit rolls back to.
      burstRef.current = {
        toTop,
        priorityBefore: burstRef.current?.priorityBefore ?? applied.priorityBefore,
      };
    }
    schedule();
  };
}
