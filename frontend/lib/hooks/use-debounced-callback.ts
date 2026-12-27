'use client';

import * as React from 'react';

/**
 * Debounce a callback (trailing edge): rapid repeated calls collapse into a single invocation,
 * `delayMs` after the LAST call, using that last call's args. Reading `callback` off a ref (kept
 * fresh every render) means a stale closure is never the one that fires. A call still pending on
 * unmount is cancelled rather than firing against an unmounted caller — unless `flushOnUnmount`,
 * for a callback that saves what the user already sees as done: it runs then, at once.
 */
export function useDebouncedCallback<Args extends unknown[]>(
  callback: (...args: Args) => void,
  delayMs: number,
  { flushOnUnmount = false }: { flushOnUnmount?: boolean } = {},
): (...args: Args) => void {
  // Kept fresh via an effect, not a render-body write, so the pending timeout always fires the
  // latest closure without needing to be a `useCallback` dep (mirrors the stores' `*Ref` pattern).
  const callbackRef = React.useRef(callback);
  React.useEffect(() => {
    callbackRef.current = callback;
  }, [callback]);

  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const argsRef = React.useRef<Args | null>(null);

  React.useEffect(
    () => () => {
      if (timeoutRef.current === null) return;
      globalThis.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
      if (flushOnUnmount && argsRef.current !== null) callbackRef.current(...argsRef.current);
    },
    [flushOnUnmount],
  );

  return React.useCallback(
    (...args: Args) => {
      if (timeoutRef.current !== null) globalThis.clearTimeout(timeoutRef.current);
      argsRef.current = args;
      timeoutRef.current = globalThis.setTimeout(() => {
        timeoutRef.current = null;
        callbackRef.current(...args);
      }, delayMs);
    },
    [delayMs],
  );
}
