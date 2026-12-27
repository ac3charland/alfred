import type { RealtimeClient } from '@supabase/supabase-js';

/**
 * Run `join` — a store's `.subscribe()` calls — only once the realtime socket holds the signed-in
 * session's JWT. Returns a cancel for the effect's cleanup, so an unmount that beats the token
 * joins nothing.
 *
 * A channel's join payload is frozen the moment `.subscribe()` runs. On a fresh page load the
 * browser client hasn't read the session yet, so a join sent straight from a mount effect carries
 * no token and the server subscribes it as `anon` — which the `authenticated`-only RLS policies
 * let see nothing, silently. supabase-js re-sends a token to a joined channel only when it
 * CHANGES, and it has already stored this one by the time the join lands, so the channel stays
 * anon until the JWT next rotates (up to an hour): a store that looks live and never updates
 * (ALF-258). `setAuth()` with no argument loads the session's token through the client's own
 * callback (so refreshes still flow); a join sent after it carries that token.
 *
 * Register handlers with `.on()` before calling this — only the join waits.
 */
export function joinWhenAuthenticated(realtime: RealtimeClient, join: () => void): () => void {
  let cancelled = false;
  const run = () => {
    if (!cancelled) join();
  };
  // A failed token read still joins: an anon channel is no worse than none, and the next token
  // the client does read is pushed to it.
  void realtime.setAuth().then(run, run);
  return () => {
    cancelled = true;
  };
}

/**
 * Drop the keys a realtime UPDATE did not carry, so a patch built from `payload.new` leaves those
 * columns as the store holds them.
 *
 * `payload.new` is typed as a whole row but isn't always one: Postgres leaves a large (TOASTed)
 * value out of the replication stream when the UPDATE didn't change it, so the column is absent
 * and reads as `undefined`. Spread into a store row, that erases the value and breaks every
 * `=== null` guard downstream (ALF-277). An explicit `null` is a real write and is kept.
 */
export function presentColumns<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}
