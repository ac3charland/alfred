/** What an optimistic jump hands back: the priority a failed commit rolls the story back to. */
export interface JumpApplied {
  priorityBefore: number | null;
}

/**
 * The click handler behind every top/bottom priority jump — the Backlog row's chevron pairs and
 * the story detail modal's priority controls: re-rank on screen, then queue the write at once.
 * No debounce: the store sends writes in the order it is handed them, so a delay here would let
 * a later click reach the server first (ALF-250).
 *
 * Returns a `(toTop: boolean) => void`, inert while `storyRef` is null (the view row type is
 * all-nullable).
 */
export function priorityJump(
  storyRef: string | null,
  apply: (ref: string, toTop: boolean) => JumpApplied | null,
  commit: (ref: string, toTop: boolean, priorityBefore: number | null) => Promise<void>,
): (toTop: boolean) => void {
  return (toTop) => {
    if (storyRef === null) return;
    const applied = apply(storyRef, toTop);
    if (applied !== null) void commit(storyRef, toTop, applied.priorityBefore);
  };
}
