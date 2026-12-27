/**
 * The notify tick's database calls: one RPC that claims everything due to send, and one PATCH
 * per claim that records how its send went. Eligibility, dedupe and abandonment all live in the
 * RPC (`claim_notifications`), so the Worker never decides what is due — it only sends it.
 */
import { type SupabaseEnv, fetchJson, restQueryUrl } from '../supabase';

/** A JSON `null`, parsed rather than written: `unicorn/no-null` bans the literal here. */
const JSON_NULL: unknown = JSON.parse('null');

/**
 * One claim as the RPC returns it — JSON nulls for the other kinds' fields. A `morning_digest` or
 * `comms_today_overdue` claim carries none: the tick reads its facts separately.
 */
export interface NotificationClaim {
  id: string;
  kind: 'comms_asap' | 'task_due' | 'morning_digest' | 'comms_asap_overdue' | 'comms_today_overdue';
  attempts: number;
  /** comms_asap, comms_asap_overdue: the roster name, else the sender's name, else their handle. */
  sender: string | null;
  /** comms_asap, comms_asap_overdue: the account's label. */
  account: string | null;
  /** comms_asap, comms_asap_overdue: the current verdict's one-line ask. */
  ask: string | null;
  /** task_due: the task's title. */
  title: string | null;
  /** task_due: `HH:MM:SS`, as PostgREST spells a `time`. */
  due_time: string | null;
}

/**
 * Claim this tick's pings: the retries first, then whatever just became true, at most `limit`.
 * `zone` is the IANA zone a task's floating due time and the digest time are read in.
 * `digest` and `todayAlert` (`HH:MM`) turn the morning digest and the evening round-up on; without
 * one, the RPC claims no new one.
 */
export function claimNotifications(
  env: SupabaseEnv,
  now: Date,
  zone: string,
  limit: number,
  times: { digest?: string | undefined; todayAlert?: string | undefined } = {},
): Promise<NotificationClaim[]> {
  return fetchJson<NotificationClaim[]>(
    env,
    restQueryUrl(env, 'rpc/claim_notifications', {}),
    {
      method: 'POST',
      body: JSON.stringify({
        p_now: now.toISOString(),
        p_zone: zone,
        p_limit: limit,
        p_asap_overdue: true,
        // Left out of the JSON when undefined: both parameters default to NULL, which is off.
        p_digest_time: times.digest,
        p_today_alert_time: times.todayAlert,
      }),
    },
    'POST rpc/claim_notifications',
  );
}

/** Record a delivered ping: when, Telegram's id for it, and the text exactly as sent. */
export async function markSent(
  env: SupabaseEnv,
  id: string,
  sent: { at: Date; messageId: number; text: string },
): Promise<void> {
  await fetchJson<unknown[]>(
    env,
    restQueryUrl(env, 'notifications', { id: `eq.${id}` }),
    {
      method: 'PATCH',
      body: JSON.stringify({
        sent_at: sent.at.toISOString(),
        telegram_message_id: sent.messageId,
        text: sent.text,
      }),
    },
    `PATCH notifications (${id})`,
  );
}

/**
 * Count a failed attempt and release the claim, so the next tick retries it. `attempts` is the
 * count the claim came back with; the RPC stops re-returning a claim once it reaches the ceiling.
 */
export async function recordFailedAttempt(
  env: SupabaseEnv,
  id: string,
  attempts: number,
  error: string,
): Promise<void> {
  await fetchJson<unknown[]>(
    env,
    restQueryUrl(env, 'notifications', { id: `eq.${id}` }),
    {
      method: 'PATCH',
      body: JSON.stringify({ attempts: attempts + 1, last_error: error, leased_at: JSON_NULL }),
    },
    `PATCH notifications (${id})`,
  );
}

/**
 * Count a send that may have been shown (a timeout, a network failure, a 5xx) WITHOUT releasing
 * it. Its lease runs out and the RPC abandons it, as it does a sent ping whose recording failed:
 * Telegram offers no way to tell, so it is never resent.
 */
export async function recordUncertainAttempt(
  env: SupabaseEnv,
  id: string,
  attempts: number,
  error: string,
): Promise<void> {
  await fetchJson<unknown[]>(
    env,
    restQueryUrl(env, 'notifications', { id: `eq.${id}` }),
    { method: 'PATCH', body: JSON.stringify({ attempts: attempts + 1, last_error: error }) },
    `PATCH notifications (${id})`,
  );
}

/** Give up on a claim with nothing left to say: its subject was dealt with before it was built. */
export async function abandonClaim(env: SupabaseEnv, id: string, at: Date): Promise<void> {
  await fetchJson<unknown[]>(
    env,
    restQueryUrl(env, 'notifications', { id: `eq.${id}` }),
    { method: 'PATCH', body: JSON.stringify({ abandoned_at: at.toISOString() }) },
    `PATCH notifications (${id})`,
  );
}

/**
 * Hand claims back unsent and uncounted — the ones a tick was given but never got to, or stopped
 * on (a rate limit, a systemic failure) — so the next tick retries them. A claim left leased is
 * abandoned once its lease runs out: the RPC reads an unreleased lease as "may have been sent".
 */
export async function releaseClaims(env: SupabaseEnv, ids: readonly string[]): Promise<void> {
  await fetchJson<unknown[]>(
    env,
    restQueryUrl(env, 'notifications', { id: `in.(${ids.join(',')})` }),
    { method: 'PATCH', body: JSON.stringify({ leased_at: JSON_NULL }) },
    `PATCH notifications (release ${String(ids.length)})`,
  );
}
