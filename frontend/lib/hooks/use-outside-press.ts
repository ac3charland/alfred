'use client';

import * as React from 'react';

/** How far a finger may drift and still have tapped rather than dragged. */
const TAP_SLOP_PX = 10;

/**
 * Call `onPress` for a pointer press on a target `isOutside` accepts.
 *
 * A mouse or pen counts on `pointerdown`, which fires before focus moves. A touch counts only
 * once it completes as a tap (lifted close to where it landed, never cancelled): every scroll
 * starts with a `pointerdown`, and dismissing on that would throw away what was being typed.
 */
export function useOutsidePress(
  isOutside: (target: Node) => boolean,
  onPress: () => void,
  enabled = true,
): void {
  // Held in a ref so a re-render between a touch's down and up cannot lose the pending tap.
  const callbacks = React.useRef({ isOutside, onPress });
  React.useEffect(() => {
    callbacks.current = { isOutside, onPress };
  });

  React.useEffect(() => {
    if (!enabled) return;
    let pending: { id: number; x: number; y: number } | null = null;

    const handlePointerDown = (event: PointerEvent) => {
      pending = null;
      const target = event.target;
      if (!(target instanceof Node) || !callbacks.current.isOutside(target)) return;
      if (event.pointerType === 'touch') {
        pending = { id: event.pointerId, x: event.clientX, y: event.clientY };
        return;
      }
      callbacks.current.onPress();
    };
    const handlePointerUp = (event: PointerEvent) => {
      const down = pending;
      if (down?.id !== event.pointerId) return;
      pending = null;
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > TAP_SLOP_PX) return;
      callbacks.current.onPress();
    };
    const handlePointerCancel = () => {
      pending = null;
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('pointerup', handlePointerUp);
    document.addEventListener('pointercancel', handlePointerCancel);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('pointerup', handlePointerUp);
      document.removeEventListener('pointercancel', handlePointerCancel);
    };
  }, [enabled]);
}
