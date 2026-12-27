/**
 * ALF-345 demo harness: the notify tick at 07:00, 07:01 and 07:06 against the real
 * `claim_notifications` on a throwaway PostgreSQL. The scripted Telegram posts every message it
 * receives, and the first send's answer never comes back.
 *
 *   node --import ./workers/scripts/ts-resolve.mjs docs/demos/ALF-345-double-briefing/harness.ts
 */
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import { runNotifyTick } from '../../../workers/src/notify/tick.ts';

const cluster = await startCluster();
const db = new pg.Client({
  host: cluster.host,
  port: cluster.port,
  user: cluster.user,
  database: cluster.database,
});

const chat: string[] = [];
let tickAt = '';

/** Supabase REST becomes the same SQL; Telegram posts, then loses its first answer. */
async function fakeFetch(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  const body = JSON.parse((init?.body as string | undefined) ?? '{}') as Record<string, unknown>;
  if (url.hostname === 'api.telegram.org') {
    chat.push(tickAt);
    if (chat.length === 1) {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    return Response.json({ ok: true, result: { message_id: chat.length } });
  }
  if (url.pathname === '/rest/v1/rpc/claim_notifications') {
    const { rows } = await db.query(`select * from claim_notifications($1, $2, $3, $4)`, [
      body['p_now'],
      body['p_zone'],
      body['p_limit'],
      body['p_digest_time'],
    ]);
    return Response.json(rows);
  }
  if (url.pathname === '/rest/v1/rpc/digest_facts') {
    const { rows } = await db.query<{ facts: unknown }>(`select digest_facts($1, $2) as facts`, [
      body['p_now'],
      body['p_zone'],
    ]);
    return Response.json(rows[0]?.facts);
  }
  if (url.pathname === '/rest/v1/notifications' && init?.method === 'PATCH') {
    const ids = (url.searchParams.get('id') ?? '').replaceAll(/^(eq\.|in\.\()|\)$/g, '');
    const columns = Object.keys(body);
    const sets = columns.map((column, index) => `${column} = $${String(index + 2)}`);
    await db.query(
      `update notifications set ${sets.join(', ')} where id = any(string_to_array($1, ',')::uuid[])`,
      [ids, ...columns.map((column) => body[column])],
    );
    return Response.json([{}]);
  }
  throw new Error(`unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
}

try {
  await db.connect();
  await bootstrapSupabase(db);
  await applyMigrations(db);
  globalThis.fetch = fakeFetch as typeof fetch;
  console.warn = () => {}; // the opener has no API key here

  const env = {
    SUPABASE_URL: 'https://demo.supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'demo',
    TELEGRAM_BOT_TOKEN: '123456:not-a-real-token',
    TELEGRAM_CHAT_ID: '1',
    ALFRED_APP_URL: 'https://alfred.example',
    CLASSIFIER_TIMEZONE: 'America/Chicago',
    DIGEST_TIME: '07:00',
  };

  for (const time of ['07:00', '07:01', '07:06']) {
    tickAt = time;
    const now = new Date(`2031-01-15T${time}:22-06:00`);
    const { failures, ...counts } = await runNotifyTick(env, now);
    console.log(`tick ${time} ${JSON.stringify(counts)}`);
    for (const failure of failures) console.log(`  ${failure.replace(/[0-9a-f-]{36}/, '<id>')}`);
  }

  console.log(`\nbriefings in the chat: ${String(chat.length)} (posted at ${chat.join(', ')})`);
  const { rows } = await db.query<Record<string, unknown>>(
    `select fire_key, attempts, last_error, sent_at is not null as sent,
            abandoned_at is not null as abandoned
       from notifications`,
  );
  for (const row of rows) console.log(JSON.stringify(row));
} finally {
  await db.end();
  cluster.stop();
}
