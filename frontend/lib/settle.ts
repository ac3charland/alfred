/**
 * Await a store write whose failure is ALREADY handled: an optimistic store action rolls the row
 * back and toasts, then re-throws so a caller MAY react. A call site with nothing to add still
 * has to account for that rejection, or it becomes an unhandled rejection in the browser (and a
 * failing test whenever a click exercises the rollback path).
 *
 * Call it as `void settle(action(...))` from an event handler: the handler stays synchronous,
 * the write still runs, and the promise is accounted for. It exists because the inline no-op
 * `.catch()` can't be written: `unicorn/no-useless-undefined` autofixes `() => undefined` into
 * the `() => {}` that `no-empty-function` rejects.
 */
export async function settle(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch {
    // Deliberately swallowed. The store's `onError` has already surfaced this to the owner and
    // restored the row; anything more here would be a second message for one failure.
  }
}
