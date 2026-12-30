'use client';

import * as React from 'react';

/** Size the box to its content, holding the parent so the page's scroll position survives. */
function fitHeight(textarea: HTMLTextAreaElement): void {
  const parent = textarea.parentElement;
  if (!parent) return;
  parent.style.height = `${String(parent.offsetHeight)}px`;
  textarea.style.height = 'auto';
  textarea.style.height = `${String(textarea.scrollHeight)}px`;
  parent.style.height = '';
}

/**
 * Fit a textarea to what's typed, refitting when `value` changes or the window re-wraps it.
 * Resetting to `auto` first is what lets it shrink again: a textarea's scrollHeight never drops
 * below the box it already occupies. The parent is held at its current height while measuring:
 * the collapse would otherwise shorten the document mid-measure and the browser would clamp the
 * page's scroll position, jumping a scrolled page.
 *
 * `held` keeps the current height for now; `enabled: false` leaves the box to `rows`.
 */
export function useAutosizeTextarea(
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
  value: string,
  { held = false, enabled = true }: { held?: boolean; enabled?: boolean } = {},
): void {
  const fit = React.useCallback(() => {
    if (textareaRef.current) fitHeight(textareaRef.current);
  }, [textareaRef]);

  // Before paint, so a pasted or restored draft never flashes at the wrong height.
  React.useLayoutEffect(() => {
    // Back to `rows` when the box stops being sized (e.g. the window widens past the phone).
    if (!enabled) textareaRef.current?.style.removeProperty('height');
    else if (!held) fit();
  }, [value, held, enabled, fit, textareaRef]);

  React.useEffect(() => {
    if (!enabled) return;
    globalThis.addEventListener('resize', fit);
    return () => {
      globalThis.removeEventListener('resize', fit);
    };
  }, [enabled, fit]);
}
