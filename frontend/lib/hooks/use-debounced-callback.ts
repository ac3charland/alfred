'use client';

import * as React from 'react';

/**
 * Debounce a callback (trailing edge): rapid repeated calls collapse into a single invocation,
 * `delayMs` after the LAST call, using that last call's args. Reading `callback` off a ref (kept
 * fresh every render) means a stale closure is never the one that fires. Any call still pending
 * on unmount is cancelled rather than firing against an unmounted caller — unless
 * `flushOnUnmount`, for a callback that saves something the screen already shows: it fires then.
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

  const pendingRef = React.useRef<{ timeout: ReturnType<typeof setTimeout>; args: Args } | null>(
    null,
  );

  React.useEffect(
    () => () => {
      const pending = pendingRef.current;
      if (pending === null) return;
      pendingRef.current = null;
      globalThis.clearTimeout(pending.timeout);
      if (flushOnUnmount) callbackRef.current(...pending.args);
    },
    [flushOnUnmount],
  );

  return React.useCallback(
    (...args: Args) => {
      if (pendingRef.current !== null) globalThis.clearTimeout(pendingRef.current.timeout);
      const timeout = globalThis.setTimeout(() => {
        pendingRef.current = null;
        callbackRef.current(...args);
      }, delayMs);
      pendingRef.current = { timeout, args };
    },
    [delayMs],
  );
}
