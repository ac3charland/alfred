/**
 * ALF-345 demo harness: what the owner's phone receives when a Telegram send goes unanswered.
 *
 *   node --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-345-duplicate-digest/harness.ts <section>
 *
 *   incident  the production morning: the 7:00 digest reaches the phone, Telegram's reply does not
 *             arrive within the Worker's 10 s timeout, and the 7:01 tick runs
 *   outcomes  one due-task ping per kind of reply, three ticks each
 *
 * WHAT IS REAL AND WHAT IS STOOD UP LOCALLY
 *
 *   real   tick.ts, telegram.ts, store.ts, the digest modules, the Anthropic SDK, and
 *          claim_notifications / digest_facts on a throwaway PostgreSQL with every migration.
 *   local  the global fetch: Supabase REST calls become the same SQL against that database, the
 *          model call is answered with a different opener each time, and Telegram is a stand-in
 *          that puts a message on the "phone" and then answers — or doesn't — as each case says.
 */
import process from 'node:process';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import { runNotifyTick } from '../../../workers/src/notify/tick';

const env = {
  SUPABASE_URL: 'https://demo.supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'demo',
  TELEGRAM_BOT_TOKEN: '123456:not-a-real-token',
  TELEGRAM_CHAT_ID: '1',
  ALFRED_APP_URL: 'https://alfred-six-gamma.vercel.app',
  CLASSIFIER_TIMEZONE: 'America/Chicago',
  ANTHROPIC_API_KEY: 'demo-key',
  DIGEST_MODEL: 'claude-sonnet-5',
  DIGEST_TIME: '07:00',
};

/**
 * How the stand-in treats one send. `delivered` says whether the message reaches the phone —
 * which the Worker cannot see: all it gets is the reply, or the lack of one.
 */
type Reply =
  | { kind: 'ok' }
  | { kind: 'slow' } // delivered, no reply before the Worker's timeout
  | { kind: 'dropped' } // delivered, connection lost before the reply
  | { kind: 'status'; status: number; delivered: boolean; body: unknown };

interface World {
  db: pg.Client;
  phone: string[];
  script: Reply[];
}

function phoneReceives(world: World, text: string): number {
  world.phone.push(text);
  return world.phone.length + 4;
}

async function telegram(world: World, text: string, signal?: AbortSignal | null): Promise<Response> {
  const reply = world.script.shift() ?? { kind: 'ok' };
  if (reply.kind === 'status') {
    if (reply.delivered) phoneReceives(world, text);
    return Response.json(reply.body, { status: reply.status });
  }
  const id = phoneReceives(world, text);
  if (reply.kind === 'dropped') throw new TypeError('Network connection lost.');
  if (reply.kind === 'slow') {
    // Rejects with the Worker's own AbortSignal.timeout reason, 10 real seconds from now.
    return new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
    });
  }
  return Response.json({ ok: true, result: { message_id: id } });
}

function standIn(world: World): typeof fetch {
  let openers = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const body = JSON.parse((init?.body as string | undefined) ?? '{}') as Record<string, unknown>;
    if (url.hostname === 'api.telegram.org') {
      return telegram(world, body['text'] as string, init?.signal);
    }
    if (url.hostname === 'api.anthropic.com') {
      openers += 1;
      const opener =
        openers === 1
          ? 'The invoice is late, so start there.'
          : 'Start with the late invoice before anything else.';
      return Response.json({
        id: `msg_${String(openers)}`,
        type: 'message',
        role: 'assistant',
        model: 'claude-sonnet-5',
        content: [{ type: 'text', text: JSON.stringify({ opener }) }],
        stop_reason: 'end_turn',
        stop_sequence: JSON.parse('null') as null,
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    }
    if (url.pathname === '/rest/v1/rpc/claim_notifications') {
      const { rows } = await world.db.query(
        `select * from claim_notifications($1::timestamptz, $2, $3, $4::time)`,
        [body['p_now'], body['p_zone'], body['p_limit'], body['p_digest_time']],
      );
      return Response.json(rows);
    }
    if (url.pathname === '/rest/v1/rpc/digest_facts') {
      const { rows } = await world.db.query<{ facts: unknown }>(
        `select digest_facts($1::timestamptz, $2) as facts`,
        [body['p_now'], body['p_zone']],
      );
      return Response.json(rows[0]?.facts);
    }
    if (url.pathname === '/rest/v1/notifications' && init?.method === 'PATCH') {
      const filter = url.searchParams.get('id') ?? '';
      const ids = filter.replace(/^eq\.|^in\.\(|\)$/g, '').split(',');
      const columns = Object.keys(body);
      const sets = columns.map((column, index) => `${column} = $${String(index + 2)}`);
      await world.db.query(
        `update notifications set ${sets.join(', ')} where id = any ($1::uuid[])`,
        [ids, ...columns.map((column) => body[column])],
      );
      return Response.json([{}]);
    }
    throw new Error(`unexpected request: ${init?.method ?? 'GET'} ${url.pathname}`);
  }) as typeof fetch;
}

async function withWorld(run: (world: World) => Promise<void>): Promise<void> {
  const cluster = await startCluster();
  const db = new pg.Client({
    host: cluster.host,
    port: cluster.port,
    user: cluster.user,
    database: cluster.database,
  });
  const realFetch = globalThis.fetch;
  try {
    await db.connect();
    await bootstrapSupabase(db);
    await applyMigrations(db);
    const world: World = { db, phone: [], script: [] };
    globalThis.fetch = standIn(world);
    await run(world);
  } finally {
    globalThis.fetch = realFetch;
    await db.end();
    cluster.stop();
  }
}

async function tick(world: World, label: string, at: string): Promise<void> {
  const before = world.phone.length;
  const { failures, ...counts } = await runNotifyTick(env, new Date(at));
  console.log(
    `  ${label}  claimed=${String(counts.claimed)} sent=${String(counts.sent)} ` +
      `failed=${String(counts.failed)} abandoned=${String(counts.abandoned)} ` +
      `→ ${String(world.phone.length - before)} new on the phone`,
  );
  for (const failure of failures) {
    console.log(`        ${failure.replace(/[0-9a-f-]{36}/, '<id>')}`);
  }
}

async function row(world: World): Promise<void> {
  const { rows } = await world.db.query<Record<string, unknown>>(
    `select fire_key, attempts, last_error, sent_at is not null as sent,
            abandoned_at is not null as abandoned, telegram_message_id
       from notifications order by claimed_at`,
  );
  for (const found of rows) {
    console.log(
      `  row   attempts=${String(found['attempts'])} sent=${String(found['sent'])} ` +
        `abandoned=${String(found['abandoned'])} ` +
        `message_id=${String(found['telegram_message_id'] ?? '-')}`,
    );
    console.log(`        last_error=${String(found['last_error'] ?? '-')}`);
  }
}

async function incident(): Promise<void> {
  await withWorld(async (world) => {
    await world.db.query(
      `insert into items (title, item_type, due_date)
         values ('Send the invoice', 'task', '2026-11-07T00:00:00Z')`,
    );
    world.script = [{ kind: 'slow' }];

    console.log('2026-11-09, Chicago. Telegram takes the first send but is slow to answer.\n');
    await tick(world, '7:00:22', '2026-11-09T13:00:22Z');
    await tick(world, '7:01:22', '2026-11-09T13:01:22Z');
    await tick(world, '7:07:22', '2026-11-09T13:07:22Z');
    console.log();
    await row(world);
    console.log(`\n  digests on the phone: ${String(world.phone.length)}`);
    for (const text of world.phone) console.log(`    ${text.split('\n')[1] ?? ''}`);
  });
}

async function outcomes(): Promise<void> {
  const refused = (status: number, delivered = false): Reply => ({
    kind: 'status',
    status,
    delivered,
    body: { ok: false, description: 'scripted' },
  });
  const cases: [string, Reply][] = [
    ['connection lost after Telegram took it', { kind: 'dropped' }],
    ['502 from in front of Telegram, message taken', refused(502, true)],
    ['200 whose body cannot be read', { kind: 'status', status: 200, delivered: true, body: '' }],
    ['429: Telegram says it did not take it', refused(429)],
    ['409: Telegram says it did not take it', refused(409)],
  ];
  await withWorld(async (world) => {
    for (const [name, reply] of cases) {
      await world.db.query('delete from notifications');
      await world.db.query('delete from items');
      await world.db.query(
        `insert into items (title, item_type, due_date, due_time)
           values ('Call the dentist', 'task', '2026-11-09T00:00:00Z', '15:00')`,
      );
      world.phone = [];
      world.script = [reply];
      console.log(name);
      await tick(world, '3:00', '2026-11-09T21:00:10Z');
      await tick(world, '3:01', '2026-11-09T21:01:10Z');
      await tick(world, '3:07', '2026-11-09T21:07:10Z');
      console.log(`  pings on the phone: ${String(world.phone.length)}\n`);
    }
  });
}

const section = process.argv[2];
if (section === 'incident') await incident();
else if (section === 'outcomes') await outcomes();
else {
  console.error('usage: harness.ts incident|outcomes');
  process.exit(1);
}
