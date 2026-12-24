'use client';

import { useDebouncedCallback } from '@/lib/hooks/use-debounced-callback';

/** A priority nudge re-ranks on screen instantly; only the network sync waits this long. */
export const MOVE_SYNC_DEBOUNCE_MS = 200;

/**
 * The instant-apply + debounced-commit pattern shared by every top/bottom priority jump — the
 * Backlog row's chevron pairs and the story detail modal's priority controls: every click
 * re-ranks the story on screen immediately, and the network sync goes out once the clicks
 * settle (or the control unmounts first). The store's rank queue keeps only the latest direction
 * of a burst and owns rollback.
 *
 * Returns a `(toTop: boolean) => void`, inert while `storyRef` is null (the view row type is
 * all-nullable).
 */
export function useMoveBurst(
  storyRef: string | null,
  apply: (ref: string, toTop: boolean) => unknown,
  commit: (ref: string) => Promise<void>,
): (toTop: boolean) => void {
  const flush = useDebouncedCallback(
    (ref: string) => {
      void commit(ref);
    },
    MOVE_SYNC_DEBOUNCE_MS,
    { flushOnUnmount: true },
  );

  return (toTop: boolean) => {
    if (storyRef === null) return;
    apply(storyRef, toTop);
    flush(storyRef);
  };
}
