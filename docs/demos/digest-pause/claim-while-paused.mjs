/**
 * The pause, against a REAL Postgres: what `claim_notifications` claims for the morning digest
 * while `digest_pause` holds a row, and once it doesn't.
 *
 * Boots the database package's throwaway cluster, applies every migration exactly as production
 * does, then calls the RPC as the Worker does (as `service_role`, digest at 07:00 Chicago) at fixed
 * instants in 2031 — far from the wall clock — with an ASAP message waiting each morning, so the
 * pings the pause must NOT silence show up beside the digest it does.
 *
 * Only kinds and dates are printed, never ids or timestamps, so `demo -- verify` stays green.
 *
 * Run from the repo root: `node docs/demos/digest-pause/claim-while-paused.mjs`
 */
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

/** 07:05 on `date` in Chicago (CST, UTC−6, in January). */
const morning = (date) => `${date}T07:05:00-06:00`;

let messages = 0;

/** An inbound message the model just judged ASAP — a ping the pause must leave alone. */
async function asapMessage(client, at) {
  messages += 1;
  const { rows: account } = await client.query(
    `insert into comm_accounts (key, kind, label, home)
       values ($1, 'imessage', 'iMessage', 'daemon') returning id`,
    [`demo-${String(messages)}`],
  );
  const { rows: message } = await client.query(
    `insert into comm_messages (account_id, source_id, thread_key, sender_handle, sender_name,
                                received_at, direction, tier, judged_by)
       values ($1, $2, $2, 'dana@example.com', 'Dana', $3, 'inbound', 'asap', 'model')
       returning id`,
    [account[0].id, `demo-msg-${String(messages)}`, at],
  );
  const { rows: verdict } = await client.query(
    `insert into comm_verdicts (message_id, tier, owes_reply, ask, reason, provider, model,
                                prompt_version, rubric_version, example_set_version, created_at)
       values ($1, 'asap', true, 'Pick up the kids at 4?', 'r', 'anthropic', 'm', 1, 1, 1, $2)
       returning id`,
    [message[0].id, at],
  );
  await client.query(`update comm_messages set verdict_id = $2 where id = $1`, [
    message[0].id,
    verdict[0].id,
  ]);
}

async function tick(client, date) {
  await asapMessage(client, `${date}T07:03:00-06:00`);
  await client.query('set role service_role');
  const { rows } = await client.query(
    `select kind from claim_notifications($1::timestamptz, 'America/Chicago', 20, '07:00'::time)`,
    [morning(date)],
  );
  await client.query('reset role');
  const kinds = rows.map((row) => row.kind).join(' + ') || 'nothing';
  console.log(`  ${date} 07:05 → ${kinds}`);
}

async function pause(client, resumeOn) {
  await client.query(
    `insert into digest_pause (resume_on) values ($1::date)
       on conflict (id) do update set resume_on = excluded.resume_on`,
    [resumeOn],
  );
}

async function main() {
  const cluster = await startCluster();
  const client = new pg.Client({
    host: cluster.host,
    port: cluster.port,
    user: cluster.user,
    database: cluster.database,
  });

  try {
    await client.connect();
    await bootstrapSupabase(client);
    await applyMigrations(client);

    console.log('Not paused:');
    await tick(client, '2031-01-05');

    console.log('\nPaused until 2031-01-08 (the first morning it comes back):');
    await pause(client, '2031-01-08');
    await tick(client, '2031-01-06');
    await tick(client, '2031-01-07');
    await tick(client, '2031-01-08');

    console.log('\nPaused with no end date:');
    await pause(client, null);
    await tick(client, '2031-01-09');
    await tick(client, '2031-02-20');

    console.log('\nResume now (the row is deleted):');
    await client.query('delete from digest_pause');
    await tick(client, '2031-02-21');

    const { rows } = await client.query('select count(*)::int as n from digest_pause');
    console.log(`\ndigest_pause rows left: ${String(rows[0].n)}`);
  } finally {
    await client.end();
    cluster.stop();
  }
}

await main();
