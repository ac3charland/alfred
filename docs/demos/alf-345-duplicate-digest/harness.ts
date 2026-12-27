/**
 * The 7 AM tick against a Telegram that posts the message but answers too late.
 *
 *   node --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-345-duplicate-digest/harness.ts
 *
 * Real: runNotifyTick, telegram.ts, store.ts, claim_notifications and digest_facts, on a throwaway
 * PostgreSQL with every migration. Stood up locally: the global fetch. Supabase REST becomes the
 * same SQL, and Telegram "delivers", then fails the first reply with the TimeoutError production
 * logged. No Anthropic key is set, so the digest goes out without its opener.
 */
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import { runNotifyTick } from '../../../workers/src/notify/tick';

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

  let delivered = 0;
  console.warn = () => {};
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const body = JSON.parse((init?.body as string | undefined) ?? '{}') as Record<string, unknown>;
    if (url.hostname === 'api.telegram.org') {
      delivered += 1;
      console.log(`  telegram: message ${String(delivered)} lands on the phone`);
      if (delivered === 1) {
        console.log('  telegram: ...but the reply takes too long');
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      return Response.json({ ok: true, result: { message_id: delivered } });
    }
    if (url.pathname === '/rest/v1/rpc/claim_notifications') {
      const { rows } = await db.query('select * from claim_notifications($1, $2, $3, $4)', [
        body['p_now'],
        body['p_zone'],
        body['p_limit'],
        body['p_digest_time'],
      ]);
      return Response.json(rows);
    }
    if (url.pathname === '/rest/v1/rpc/digest_facts') {
      const { rows } = await db.query<{ facts: unknown }>('select digest_facts($1, $2) as facts', [
        body['p_now'],
        body['p_zone'],
      ]);
      return Response.json(rows[0]?.facts);
    }
    const id = (url.searchParams.get('id') ?? '').replace(/^eq\./, '');
    const columns = Object.keys(body);
    const sets = columns.map((column, index) => `${column} = $${String(index + 2)}`);
    await db.query(`update notifications set ${sets.join(', ')} where id = $1`, [
      id,
      ...columns.map((column) => body[column]),
    ]);
    return Response.json([{}]);
  }) as typeof fetch;

  const env = {
    SUPABASE_URL: 'https://demo.supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'demo',
    TELEGRAM_BOT_TOKEN: 'demo-token',
    TELEGRAM_CHAT_ID: '1',
    ALFRED_APP_URL: 'https://alfred-six-gamma.vercel.app',
    CLASSIFIER_TIMEZONE: 'America/Chicago',
    DIGEST_TIME: '07:00',
  };

  for (const time of ['07:00', '07:01', '07:02', '07:06', '07:59']) {
    console.log(`tick ${time} Chicago`);
    const { claimed, sent, failures } = await runNotifyTick(
      env,
      new Date(`2031-01-15T${time}:00-06:00`),
    );
    console.log(`  claimed ${String(claimed)}, sent ${String(sent)}`);
    for (const failure of failures) console.log(`  ${failure.replace(/[0-9a-f-]{36}/, '<id>')}`);
  }

  const { rows } = await db.query<Record<string, unknown>>(
    `select fire_key, attempts, last_error, sent_at is not null as sent,
            abandoned_at is not null as abandoned from notifications`,
  );
  console.log(`\nmessages on the phone: ${String(delivered)}`);
  for (const row of rows) console.log(`row ${JSON.stringify(row)}`);
} finally {
  await db.end();
  cluster.stop();
}
