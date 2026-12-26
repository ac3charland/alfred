/**
 * The evening round-up: the Today threads that reached the end of the day unanswered, in one
 * message. Which evening each queued message belongs to is `today_alert_queue`'s call; this groups
 * the rows into threads by the Comms view's rule and writes the text.
 *
 * A thread is listed on the evening its newest demand came due and only counted on later ones, so
 * the count alone never causes a message. A new Today message in an old thread lists it again.
 */
import { type DigestQueueRow, groupThreads } from '../digest/threads';
import { type SupabaseEnv, fetchJson, restQueryUrl } from '../supabase';
import { type PingText, appLink, cap, escapeHtml } from './format';

/** The most threads listed; the rest are "+N more". With the caps below, under 3,500 characters. */
export const ROUND_UP_ROWS = 10;
const SENDER_CAP = 60;
const ACCOUNT_CAP = 40;
const ASK_CAP = 160;

/** One queued message as `today_alert_queue` returns it. */
export interface TodayAlertRow extends DigestQueueRow {
  /** Which round-up a Today message belongs to; null for the other tiers. */
  evening: 'this' | 'earlier' | 'next' | null;
}

export interface RoundUp {
  /** The lead of each thread due this evening, newest thread first. */
  missed: DigestQueueRow[];
  /** Today threads still open from earlier evenings. */
  older: number;
}

/** Decide what the round-up says from every queued message. */
export function prepareRoundUp(rows: TodayAlertRow[]): RoundUp {
  const evenings = new Map(rows.map((row) => [row.id, row.evening]));
  const roundUp: RoundUp = { missed: [], older: 0 };
  for (const thread of groupThreads(rows)) {
    if (thread.tier !== 'today') continue;
    const due = new Set(thread.messages.map((message) => evenings.get(message.id)));
    if (due.has('this')) roundUp.missed.push(thread.lead);
    else if (due.has('earlier')) roundUp.older += 1;
  }
  return roundUp;
}

/** `Dana · iMessage — the ask`, leaving out whatever the message lacks. */
function line({ sender, account, ask }: DigestQueueRow): string {
  const from = cap(sender ?? 'Someone', SENDER_CAP);
  const who = account === null ? from : `${from} · ${cap(account, ACCOUNT_CAP)}`;
  const text = ask?.trim() ?? '';
  return `• ${text === '' ? who : `${who} — ${cap(text, ASK_CAP)}`}`;
}

export function buildTodayOverdue({ missed, older }: RoundUp, appUrl: string): PingText {
  const headline = `Due today, unanswered · ${String(missed.length)}`;
  const lines = missed.slice(0, ROUND_UP_ROWS).map((lead) => line(lead));
  const more = missed.length - lines.length;
  if (more > 0) lines.push(`+${String(more)} more`);
  if (older > 0) lines.push(`+${String(older)} older still waiting`);
  const body = lines.join('\n');
  const url = appLink(appUrl, '/comms');
  return {
    html:
      `<b>${escapeHtml(headline)}</b>\n${escapeHtml(body)}\n` +
      `<a href="${escapeHtml(url)}">Open comms</a>`,
    plain: `${headline}\n${body}\n${url}`,
  };
}

/** This evening's round-up, or `undefined` when no thread due today is still unanswered. */
export async function composeTodayOverdue(
  env: SupabaseEnv,
  now: Date,
  zone: string,
  alertTime: string,
  appUrl: string,
): Promise<PingText | undefined> {
  const rows = await fetchJson<TodayAlertRow[]>(
    env,
    restQueryUrl(env, 'rpc/today_alert_queue', {}),
    {
      method: 'POST',
      body: JSON.stringify({ p_now: now.toISOString(), p_zone: zone, p_alert_time: alertTime }),
    },
    'POST rpc/today_alert_queue',
  );
  const roundUp = prepareRoundUp(rows);
  return roundUp.missed.length === 0 ? undefined : buildTodayOverdue(roundUp, appUrl);
}
