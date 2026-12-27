/**
 * ALF-345 demo harness — the 2026-11-09 morning, replayed:
 *
 *   node --import ./workers/scripts/ts-resolve.mjs docs/demos/ALF-345-duplicate-digest/harness.ts
 *
 * real   tick.ts, telegram.ts, store.ts, compose.ts, claim_notifications and digest_facts,
 *        unmodified, on a throwaway PostgreSQL carrying every migration.
 * local  the global fetch: Supabase REST becomes the same SQL against that database, and the
 *        Telegram chat is a list. The chat receives the first digest send but its answer never comes
 *        back — the send rejects as a Worker's AbortSignal.timeout does — which is what the
 *        production row (attempts 1, last_error TimeoutError) records. No ANTHROPIC_API_KEY, so
 *        the digest is the no-model form and makes no model call.
 */
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import { runNotifyTick } from '../../../workers/src/notify/tick';

/** A Chicago wall-clock time on 2026-11-09 (CST, UTC−6). */
const at = (time: string): Date => new Date(`2026-11-09T${time}:00-06:00`);

const cluster = await startCluster();
const db = new pg.Client({
  host: cluster.host,
  port: cluster.port,
  user: cluster.user,
  database: cluster.database,
});
try {
  await db.connect();
  await bootstrapSupabase(db);
  await applyMigrations(db);
  await db.query(
    `insert into items (title, item_type, due_date, due_time)
       values ('Call the dentist', 'task', '2026-11-09T00:00:00Z', '06:59')`,
  );

  /** Every message the owner's phone shows, in order. */
  const chat: string[] = [];
  /** Whether the next digest send, once delivered, goes unanswered. */
  let digestTimesOut = true;
  let messageId = 4;

  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const body = JSON.parse((init?.body as string | undefined) ?? '{}') as Record<string, unknown>;
    if (url.hostname === 'api.telegram.org') {
      messageId += 1;
      chat.push(`#${String(messageId)} ${String(body['text']).split('\n')[0] ?? ''}`);
      if (digestTimesOut && String(body['text']).startsWith('<b>Good morning')) {
        digestTimesOut = false;
        console.log(`  telegram: delivered #${String(messageId)}, answer never arrives`);
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      console.log(`  telegram: delivered #${String(messageId)}, answered 200`);
      return Response.json({ ok: true, result: { message_id: messageId } });
    }
    if (url.pathname === '/rest/v1/rpc/claim_notifications') {
      const { rows } = await db.query(
        `select * from claim_notifications($1::timestamptz, $2, $3, $4::time)`,
        [body['p_now'], body['p_zone'], body['p_limit'], body['p_digest_time']],
      );
      return Response.json(rows);
    }
    if (url.pathname === '/rest/v1/rpc/digest_facts') {
      const { rows } = await db.query<{ f: unknown }>(
        `select digest_facts($1::timestamptz, $2) as f`,
        [body['p_now'], body['p_zone']],
      );
      return Response.json(rows[0]?.f);
    }
    if (url.pathname === '/rest/v1/notifications' && init?.method === 'PATCH') {
      const filter = url.searchParams.get('id') ?? '';
      const ids = filter.startsWith('in.(') ? filter.slice(4, -1).split(',') : [filter.slice(3)];
      const columns = Object.keys(body);
      const sets = columns.map((column, index) => `${column} = $${String(index + 2)}`);
      await db.query(`update notifications set ${sets.join(', ')} where id = any($1::uuid[])`, [
        ids,
        ...columns.map((column) => body[column]),
      ]);
      return Response.json([{}]);
    }
    throw new Error(`unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
  }) as typeof fetch;

  const env = {
    SUPABASE_URL: 'https://demo.supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'demo',
    TELEGRAM_BOT_TOKEN: '123456:not-a-real-token',
    TELEGRAM_CHAT_ID: '1',
    ALFRED_APP_URL: 'https://alfred-six-gamma.vercel.app',
    CLASSIFIER_TIMEZONE: 'America/Chicago',
    DIGEST_TIME: '07:00',
  };

  for (const time of ['07:00', '07:01', '07:02', '07:06']) {
    console.log(`tick ${time}`);
    const { failures, ...counts } = await runNotifyTick(env, at(time));
    console.log(`  summary ${JSON.stringify(counts)}`);
    for (const failure of failures) {
      console.log(`  failure ${failure.replace(/[0-9a-f-]{36}/, '<id>')}`);
    }
  }

  const { rows } = await db.query<Record<string, unknown>>(
    `select kind, fire_key, attempts, last_error, sent_at is not null as sent,
            abandoned_at is not null as abandoned, telegram_message_id
       from notifications order by claimed_at, kind`,
  );
  console.log('\nnotifications rows:');
  for (const row of rows) {
    const key = String(row['kind']) === 'task_due' ? 'Call the dentist' : String(row['fire_key']);
    console.log(
      `  ${String(row['kind']).padEnd(14)} ${key.padEnd(16)} attempts=${String(row['attempts'])} ` +
        `sent=${String(row['sent']).padEnd(5)} abandoned=${String(row['abandoned']).padEnd(5)} ` +
        `message=${String(row['telegram_message_id'] ?? '-')} error=${String(row['last_error'] ?? '-')}`,
    );
  }
  console.log('\nthe owner’s chat:');
  for (const line of chat) console.log(`  ${line}`);
} finally {
  await db.end();
  cluster.stop();
}
