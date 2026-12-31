'use client';

import * as React from 'react';

/** `<input>` types that never raise a keyboard. */
const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

function takesText(element: Element | null): boolean {
  if (element instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(element.type);
  return (
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

/** How long a keyboard gets to slide away, for a browser that never reports it gone. */
const KEYBOARD_EXIT_MS = 500;

/**
 * True while a text field inside `surface` has focus, which is the only time an on-screen keyboard
 * can be up over it. No browser reports the keyboard itself.
 *
 * It stays true after the field is left until the visible viewport changes, or
 * {@link KEYBOARD_EXIT_MS} pass. Tapping a button takes focus off the field before it clicks, so a
 * surface that moved at once would leave the finger over something else.
 */
export function useIsTyping(surface: React.RefObject<HTMLElement | null>): boolean {
  const isLeaving = React.useRef(false);

  const subscribe = React.useCallback(
    (callback: () => void) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = () => {
        clearTimeout(timer);
        if (!isLeaving.current) return;
        isLeaving.current = false;
        callback();
      };
      const handleFocusOut = ({ target }: FocusEvent) => {
        if (!(target instanceof Element) || !takesText(target)) return;
        if (surface.current?.contains(target) !== true) return;
        isLeaving.current = true;
        clearTimeout(timer);
        timer = setTimeout(settle, KEYBOARD_EXIT_MS);
      };
      // Absent in jsdom and older browsers, where the timer alone settles it.
      const viewport = globalThis.visualViewport as VisualViewport | null | undefined;
      document.addEventListener('focusin', callback);
      document.addEventListener('focusout', handleFocusOut);
      viewport?.addEventListener('resize', settle);
      return () => {
        clearTimeout(timer);
        isLeaving.current = false;
        document.removeEventListener('focusin', callback);
        document.removeEventListener('focusout', handleFocusOut);
        viewport?.removeEventListener('resize', settle);
      };
    },
    [surface],
  );

  const getSnapshot = React.useCallback(() => {
    if (isLeaving.current) return true;
    const active = document.activeElement;
    return takesText(active) && surface.current?.contains(active) === true;
  }, [surface]);

  return React.useSyncExternalStore(subscribe, getSnapshot, () => false);
}
