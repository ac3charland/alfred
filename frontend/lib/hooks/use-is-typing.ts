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

function subscribe(callback: () => void): () => void {
  document.addEventListener('focusin', callback);
  document.addEventListener('focusout', callback);
  return () => {
    document.removeEventListener('focusin', callback);
    document.removeEventListener('focusout', callback);
  };
}

/**
 * True while a text field inside `surface` has focus, which is the only time an on-screen keyboard
 * can be up over it. No browser reports the keyboard itself.
 */
export function useIsTyping(surface: React.RefObject<HTMLElement | null>): boolean {
  const getSnapshot = React.useCallback(() => {
    const active = document.activeElement;
    return takesText(active) && surface.current?.contains(active) === true;
  }, [surface]);
  return React.useSyncExternalStore(subscribe, getSnapshot, () => false);
}
