/**
 * Replay ALF-345's morning: Telegram delivers the digest but answers after the send's timeout,
 * then the next minute's tick runs. Two real notify ticks against an in-memory `notifications`
 * row and a stub Telegram that records what reached the phone — no network, no credential:
 *
 *   npm run notify:timeout-demo -w workers
 *
 * Prints, per tick, what the tick reported, then the digests on the phone and the row as the
 * ticks left it. Deterministic, so a demo doc can exec it.
 */
import { runNotifyTick } from '../src/notify/tick.ts';

/** The one row, as `claim_notifications` and the PATCHes see it. */
const row: Record<string, unknown> = {
  id: 'd1',
  kind: 'morning_digest',
  fire_key: '2026-11-09',
  attempts: 0,
  last_error: undefined,
  leased_at: undefined,
  sent_at: undefined,
  abandoned_at: undefined,
  telegram_message_id: undefined,
};

const FACTS = {
  tasks: [],
  comms: { counts: { asap: 0, today: 0, whenever: 0 }, asks: [] },
  reader_waiting: 0,
  plan: JSON.parse('null') as unknown,
};

const phone: string[] = [];
let now = new Date('2026-11-09T13:00:22.000Z');

/** The parts of `claim_notifications` this replay exercises: leases, abandonment, retries. */
function claim(): unknown[] {
  const unsent = row['sent_at'] === undefined && row['abandoned_at'] === undefined;
  const leased = row['leased_at'];
  if (unsent && typeof leased === 'string' && Date.parse(leased) <= now.getTime() - 5 * 60_000) {
    row['abandoned_at'] = now.toISOString();
    return [];
  }
  if (!unsent || leased !== undefined || (row['attempts'] as number) >= 3) return [];
  row['leased_at'] = now.toISOString();
  const empty = JSON.parse('null') as unknown;
  const { id, kind, attempts } = row;
  return [
    {
      id,
      kind,
      attempts,
      sender: empty,
      account: empty,
      ask: empty,
      title: empty,
      due_time: empty,
    },
  ];
}

globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = decodeURIComponent(input as string);
  const body = JSON.parse((init?.body ?? '{}') as string) as Record<string, unknown>;
  if (url.includes('/rpc/claim_notifications')) return Promise.resolve(Response.json(claim()));
  if (url.includes('/rpc/digest_facts')) return Promise.resolve(Response.json(FACTS));
  if (url.includes('api.telegram.org')) {
    phone.push(body['text'] as string);
    // The first message lands, but its response comes back after the 10 s abort.
    if (phone.length === 1) {
      return Promise.reject(
        new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
      );
    }
    return Promise.resolve(Response.json({ ok: true, result: { message_id: 4 + phone.length } }));
  }
  for (const [key, value] of Object.entries(body)) row[key] = value ?? undefined;
  return Promise.resolve(Response.json([{}]));
};

const env = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'demo',
  TELEGRAM_BOT_TOKEN: 'demo-token',
  TELEGRAM_CHAT_ID: '1',
  ALFRED_APP_URL: 'https://alfred.example',
  CLASSIFIER_TIMEZONE: 'America/Chicago',
  DIGEST_TIME: '07:00',
};

// The no-model opener keeps this offline; silence its one-line notice.
console.warn = (): void => undefined;

for (const at of ['2026-11-09T13:00:22.000Z', '2026-11-09T13:01:22.000Z']) {
  now = new Date(at);
  const { claimed, sent, failed, abandoned, failures } = await runNotifyTick(env, now);
  console.log(`tick ${at.slice(11, 19)}Z`, { claimed, sent, failed, abandoned, failures });
}

console.log(`digests on the phone: ${String(phone.length)}`);
const { attempts, last_error: lastError, leased_at: leasedAt, sent_at: sentAt } = row;
console.log({
  attempts,
  last_error: lastError,
  leased_at: leasedAt,
  sent_at: sentAt,
  abandoned: row['abandoned_at'] !== undefined,
});
