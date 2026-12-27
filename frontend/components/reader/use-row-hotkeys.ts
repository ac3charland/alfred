'use client';

import * as React from 'react';

import { type ReaderHotkeyAction, readerHotkeyAction } from '@/lib/reader/hotkeys';

/** The verbs a row can run from the keyboard; navigation and Escape are the list's. */
export type RowVerb = Exclude<ReaderHotkeyAction, 'next' | 'previous' | 'deselect'>;

/** What each verb does on this row. A verb left out, or undefined, does nothing here. */
export type RowVerbs = Partial<Record<RowVerb, (() => void) | undefined>>;

function isRowVerb(action: ReaderHotkeyAction): action is RowVerb {
  return action !== 'next' && action !== 'previous' && action !== 'deselect';
}

/**
 * The selected row's verb keys, and what keeps that row on screen. The listener is live only while
 * the row is selected, so exactly one is ever attached, however long the list is.
 *
 * The default is prevented only for a verb that runs, which is also what stops the `a` that opens
 * a field from being typed into it.
 */
export function useRowHotkeys(
  selected: boolean,
  rowRef: React.RefObject<HTMLElement | null>,
  verbs: RowVerbs,
): void {
  // The latest verbs, so the listener isn't re-attached each time the row renders.
  const verbsRef = React.useRef(verbs);
  React.useEffect(() => {
    verbsRef.current = verbs;
  });

  // Bring the selected row into view when the keyboard walks onto it. `nearest` scrolls the
  // least that makes the row visible, so a row already on screen doesn't jump under the owner.
  React.useEffect(() => {
    if (!selected) return;
    const node = rowRef.current;
    // `scrollIntoView` is unimplemented under jsdom, so feature-detect before calling.
    if (node && typeof node.scrollIntoView === 'function')
      node.scrollIntoView({ block: 'nearest' });
  }, [selected, rowRef]);

  React.useEffect(() => {
    if (!selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const action = readerHotkeyAction(event);
      if (action === undefined || !isRowVerb(action)) return;
      const run = verbsRef.current[action];
      if (run === undefined) return;
      event.preventDefault();
      run();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [selected]);
}
