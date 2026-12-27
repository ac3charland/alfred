'use client';

import * as React from 'react';

/** The set with `value` in it if it was out, and out of it if it was in. */
export function toggled(set: ReadonlySet<string>, value: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

/**
 * What every Reader tick list's selection bar shares: the count it shows, and where focus goes
 * once a send has landed.
 */
export function useTickBar(
  rootRef: React.RefObject<HTMLElement | null>,
  /** How many unsent rows are ticked. */
  count: number,
): {
  /** The count to draw. */
  shownCount: number;
  /** Call when a send lands, so focus follows the list instead of dropping to the page. */
  refocus: () => void;
} {
  // The bar keeps its last count while it folds away, rather than reading "0 selected" for the
  // length of the collapse.
  const [shownCount, setShownCount] = React.useState(count);
  if (count > 0 && count !== shownCount) setShownCount(count);

  /** Set by a landed send: the bar may have folded away, taking focus with it. */
  const refocusRef = React.useRef(false);

  // After a send lands, focus follows it rather than dropping to the page: the pressed button may
  // have folded away with the bar. The first row still to tick takes it, or the first heading row
  // once there is none. Runs after every render, and only acts on the one that follows a landed
  // send — by then the sent rows are drawn and the controls re-enabled.
  React.useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
    // Only focus that was really lost moves: dropped to the page, or left inside the folded bar.
    // Focus the owner took elsewhere mid-send stays exactly where it is.
    const active = document.activeElement;
    const lost =
      active === null ||
      active === document.body ||
      (rootRef.current?.contains(active) === true && active.closest('[inert]') !== null);
    if (!lost) return;
    const next = rootRef.current?.querySelector<HTMLElement>('[role="checkbox"]');
    (next ?? rootRef.current?.querySelector<HTMLElement>('[data-heading-row]'))?.focus();
  });

  const refocus = React.useCallback(() => {
    refocusRef.current = true;
  }, []);
  return { shownCount, refocus };
}
