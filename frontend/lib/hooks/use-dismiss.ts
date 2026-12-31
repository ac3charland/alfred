'use client';

import * as React from 'react';

import { useOutsidePress } from '@/lib/hooks/use-outside-press';

/**
 * Any open Radix floating layer: a chip-picker popover / dropdown menu (both wrapped by the
 * Popper), a dialog's content, or an overlay marked `data-floating-layer` (an overlay is the
 * content's sibling, so no role covers it). All of these are PORTALED to `document.body`, so they
 * sit outside the dismissed surface's DOM subtree even though they belong to it logically.
 */
const FLOATING_LAYER_SELECTOR =
  '[data-radix-popper-content-wrapper],[role="dialog"],[data-floating-layer]';

/**
 * Dismiss a transient inline surface on an outside pointer press or the Escape key.
 *
 * Attaches document-level listeners while `enabled`, so mount/enable the caller only while the
 * surface is open. A pointer press inside `ref`, or inside any open Radix floating layer (a chip
 * picker, a menu, a dialog — all portaled OUTSIDE `ref`), is ignored so interacting with those
 * never closes the surface. Escape is likewise deferred while a floating layer is open, so the
 * first Escape closes the innermost popover and only a later Escape closes this surface. The press
 * itself follows {@link useOutsidePress} (as InlineEditField's dismiss does): a mouse on
 * `pointerdown`, a finger only on a completed tap, so scrolling never dismisses.
 */
export function useDismiss(
  ref: React.RefObject<HTMLElement | null>,
  onDismiss: () => void,
  enabled = true,
): void {
  useOutsidePress(
    (target) => {
      if (ref.current?.contains(target)) return false;
      return !(target instanceof Element && target.closest(FLOATING_LAYER_SELECTOR));
    },
    onDismiss,
    enabled,
  );

  React.useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Let an open picker / menu / dialog consume Escape first.
      if (document.querySelector(FLOATING_LAYER_SELECTOR)) return;
      onDismiss();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onDismiss, enabled]);
}
