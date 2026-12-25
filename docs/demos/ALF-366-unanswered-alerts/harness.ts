/**
 * The ALF-366 demo harness: a day of unanswered messages, tick by tick.
 *
 *   node --import ./workers/scripts/ts-resolve.mjs docs/demos/ALF-366-unanswered-alerts/harness.ts
 *
 *   real   the notify tick and everything under it, claim_notifications and today_alert_queue, on a
 *          throwaway PostgreSQL carrying every migration.
 *   local  the global fetch: Supabase REST calls become the same SQL against that database, and
 *          api.telegram.org is a stand-in phone that prints what it was sent.
 */
import process from 'node:process';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import { runNotifyTick } from '../../../workers/src/notify/tick';

/** A Chicago wall-clock time in January 2031 (CST, UTC−6). */
const cst = (day: number, time: string): Date => new Date(`2031-01-${String(day)}T${time}:00-06:00`);

const ENV = {
  SUPABASE_URL: 'https://demo.supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'demo',
  TELEGRAM_BOT_TOKEN: 'demo-bot',
  TELEGRAM_CHAT_ID: '1',
  ALFRED_APP_URL: 'https://alfred-six-gamma.vercel.app',
  CLASSIFIER_TIMEZONE: 'America/Chicago',
  TODAY_ALERT_TIME: '20:10',
};

async function main(): Promise<void> {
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
      `insert into comm_accounts (key, kind, label, home) values
         ('imessage', 'imessage', 'iMessage', 'daemon'), ('gmail', 'gmail', 'Gmail', 'worker')`,
    );

    /** A message as the judge leaves it: the row, its verdict, and the tier pointing at it. */
    const judged = async (
      at: Date,
      tier: string,
      sender: string,
      account: string,
      ask: string,
      thread = sender,
    ): Promise<void> => {
      await db.query(
        `with m as (
           insert into comm_messages (account_id, source_id, thread_key, sender_handle, sender_name,
                                      received_at)
             select id, $6, $7, $3, $3, $1 from comm_accounts where label = $4 returning id
         ), v as (
           insert into comm_verdicts (message_id, tier, owes_reply, ask, reason, provider, model,
                                      prompt_version, rubric_version, example_set_version, created_at)
             select id, $2::comm_tier, true, $5, 'r', 'anthropic', 'm', 1, 1, 1, $1 from m
         ) select 1`,
        [at.toISOString(), tier, sender, account, ask, `${sender}-${ask}`, thread],
      );
      await db.query(
        `update comm_messages m set tier = v.tier, judged_by = 'model', verdict_id = v.id
           from comm_verdicts v where v.message_id = m.id and m.tier is null`,
      );
    };
    const reply = async (sender: string): Promise<void> => {
      await db.query(
        `update comm_messages set cleared_at = now(), cleared_by = 'reply' where sender_name = $1`,
        [sender],
      );
    };

    const phone: string[] = [];
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const body = JSON.parse((init?.body as string | undefined) ?? '{}') as Record<string, unknown>;
      if (url.hostname === 'api.telegram.org') {
        phone.push(String(body['text']));
        return Response.json({ ok: true, result: { message_id: phone.length } });
      }
      const rpc = /^\/rest\/v1\/rpc\/(claim_notifications|today_alert_queue)$/.exec(url.pathname);
      if (rpc?.[1] !== undefined) {
        const names = Object.keys(body);
        const args = names.map((name, index) => `${name} => $${String(index + 1)}`).join(', ');
        const { rows } = await db.query(`select * from ${rpc[1]}(${args})`, Object.values(body));
        return Response.json(rows);
      }
      if (url.pathname === '/rest/v1/notifications' && init?.method === 'PATCH') {
        const id = (url.searchParams.get('id') ?? '').slice('eq.'.length);
        const sets = Object.keys(body).map((name, index) => `${name} = $${String(index + 2)}`);
        await db.query(`update notifications set ${sets.join(', ')} where id = $1`, [
          id,
          ...Object.values(body),
        ]);
        return Response.json([{}]);
      }
      throw new Error(`unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
    }) as typeof fetch;

    /** Run every minute's tick in [from, to] and print each one that reached the phone. */
    const run = async (day: number, from: string, to: string): Promise<void> => {
      console.log(`── Jan ${String(day)}, every minute ${from}–${to}`);
      const before = phone.length;
      for (let t = cst(day, from).getTime(); t <= cst(day, to).getTime(); t += 60_000) {
        const seen = phone.length;
        const { failures } = await runNotifyTick(ENV, new Date(t));
        for (const failure of failures) console.log(`failure: ${failure}`);
        const clock = new Date(t - 6 * 3_600_000).toISOString().slice(11, 16);
        for (const text of phone.slice(seen)) {
          console.log(`${clock}  ${text.replaceAll('\n', '\n       ')}`);
        }
      }
      if (phone.length === before) console.log('       (nothing)');
      console.log();
    };

    await judged(cst(14, '10:00'), 'today', 'Mom', 'iMessage', 'Asks whether you’re coming Sunday.');
    await judged(cst(15, '09:00'), 'asap', 'Dana', 'iMessage', 'Can you pick up the kids at 4?');
    console.log('Dana asks at 09:00 and again at 09:20. Lee asks at 09:05 and is answered at 09:30.\n');
    await run(15, '09:00', '09:04');
    await judged(cst(15, '09:05'), 'asap', 'Lee', 'Gmail', 'Is the 11:00 call still on?');
    await run(15, '09:05', '09:19');
    await judged(cst(15, '09:20'), 'asap', 'Dana', 'iMessage', 'Needs to know now.');
    await run(15, '09:20', '09:29');
    await reply('Lee');
    await run(15, '09:30', '12:00');

    await judged(cst(15, '13:00'), 'today', 'Chad', 'Gmail', 'Wants your read on the release notes.');
    await judged(cst(15, '14:00'), 'today', 'Priya', 'Gmail', 'Needs the signed form today.');
    await judged(cst(15, '15:00'), 'today', 'Sam', 'Gmail', 'Asks for the invoice.');
    await reply('Sam');
    console.log('Sam is answered; Mom’s message is from yesterday; Ana writes at 20:30.\n');
    await run(15, '20:00', '20:29');
    await judged(cst(15, '20:30'), 'today', 'Ana', 'iMessage', 'Asks what time tomorrow works.');
    await run(15, '20:30', '21:30');

    console.log('The next evening: Chad and Priya still wait.\n');
    await run(16, '20:00', '21:30');

    console.log('The evening after: nothing new, only the backlog.\n');
    await run(17, '20:00', '21:30');
  } finally {
    await db.end();
    cluster.stop();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
