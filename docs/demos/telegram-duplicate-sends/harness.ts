/**
 * The duplicate-briefing demo harness. One section per invocation:
 *
 *   node --import ./workers/scripts/ts-resolve.mjs docs/demos/telegram-duplicate-sends/harness.ts <section>
 *
 *   digest    the 7:00 tick whose send Telegram accepts but never answers, then the ticks after it
 *   outcomes  a refusal beside an unanswered send: which claim is retried and which is closed
 *
 * WHAT IS REAL AND WHAT IS STOOD UP LOCALLY
 *
 *   real   runNotifyTick and everything under it, claim_notifications and digest_facts, unmodified,
 *          on a throwaway PostgreSQL carrying every migration.
 *   local  the global fetch: Supabase REST calls become the same SQL against that database, the
 *          model answers with a new opener each call, and each Telegram send follows a script. A
 *          scripted failure still puts the message in the "chat", which is the case that matters:
 *          Telegram took it and the Worker never learned so.
 */
import process from 'node:process';

import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';
import { runNotifyTick } from '../../../workers/src/notify/tick';

const ENV = {
  SUPABASE_URL: 'https://demo.supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'demo',
  TELEGRAM_BOT_TOKEN: '123456:not-a-real-token',
  TELEGRAM_CHAT_ID: '1',
  ALFRED_APP_URL: 'https://alfred-six-gamma.vercel.app',
  CLASSIFIER_TIMEZONE: 'America/Chicago',
  ANTHROPIC_API_KEY: 'demo',
  DIGEST_MODEL: 'claude-sonnet-5',
};

const OPENERS = [
  'A quiet Wednesday, so start with the invoice.',
  'Wednesday is open: the invoice comes first.',
];

/** How Telegram answers one send, after taking the message (except a 409, which refuses it). */
type Reply = 'ok' | 'timeout' | 502 | 409;

/** A Chicago wall-clock time on 2031-01-15 (CST, UTC−6). */
const cst = (time: string): Date => new Date(`2031-01-15T${time}:00-06:00`);

async function withWorld(
  digestTime: string,
  script: Reply[],
  run: (db: pg.Client, tick: (time: string) => Promise<void>, chat: string[]) => Promise<void>,
): Promise<void> {
  const cluster = await startCluster();
  const db = new pg.Client({
    host: cluster.host,
    port: cluster.port,
    user: cluster.user,
    database: cluster.database,
  });
  const chat: string[] = [];
  let opener = 0;
  let messageId = 0;

  const rpc = async (name: string, body: Record<string, unknown>): Promise<Response> => {
    if (name === 'claim_notifications') {
      const { rows } = await db.query(
        'select * from claim_notifications($1::timestamptz, $2, $3, $4::time)',
        [body['p_now'], body['p_zone'], body['p_limit'], body['p_digest_time'] ?? null],
      );
      return Response.json(rows);
    }
    const { rows } = await db.query<{ facts: unknown }>(
      'select digest_facts($1::timestamptz, $2) as facts',
      [body['p_now'], body['p_zone']],
    );
    return Response.json(rows[0]?.facts);
  };

  const patch = async (url: URL, body: Record<string, unknown>): Promise<Response> => {
    const ids = (url.searchParams.get('id') ?? '').replace(/^(eq\.|in\.\()|\)$/g, '').split(',');
    const columns = Object.keys(body);
    const sets = columns.map((column, index) => `${column} = $${String(index + 2)}`);
    await db.query(`update notifications set ${sets.join(', ')} where id = any($1::uuid[])`, [
      ids,
      ...columns.map((column) => body[column]),
    ]);
    return Response.json([{}]);
  };

  const telegram = (body: Record<string, unknown>): Response => {
    const reply = script.shift() ?? 'ok';
    const text = String(body['text']).replaceAll(/<[^>]+>/g, '');
    const lines = text.split('\n');
    const shown = lines.slice(0, 2);
    console.log(`  telegram <- ${shown.join(' | ')}`);
    console.log(`  telegram -> ${reply === 'ok' ? '200' : String(reply)}`);
    if (reply === 409) return Response.json({ ok: false, description: 'Conflict' }, { status: 409 });
    chat.push(shown.join(' | '));
    if (reply === 'timeout') {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    if (reply === 502) {
      return Response.json({ ok: false, description: 'Bad Gateway' }, { status: 502 });
    }
    messageId += 1;
    return Response.json({ ok: true, result: { message_id: messageId } });
  };

  const model = (): Response => {
    const text = JSON.stringify({ opener: OPENERS[opener] ?? OPENERS[0] });
    opener += 1;
    return Response.json({
      id: 'msg_demo',
      type: 'message',
      role: 'assistant',
      model: ENV.DIGEST_MODEL,
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  };

  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    const body = JSON.parse((init?.body as string | undefined) ?? '{}') as Record<string, unknown>;
    if (url.hostname === 'api.telegram.org') return telegram(body);
    if (url.hostname === 'api.anthropic.com') return model();
    if (url.pathname.startsWith('/rest/v1/rpc/')) return rpc(url.pathname.slice(13), body);
    return patch(url, body);
  }) as typeof fetch;

  try {
    await db.connect();
    await bootstrapSupabase(db);
    await applyMigrations(db);
    const tick = async (time: string): Promise<void> => {
      console.log(`tick ${time}`);
      const env = { ...ENV, DIGEST_TIME: digestTime };
      const { failures, claimed, sent } = await runNotifyTick(env, cst(time));
      console.log(`  claimed ${String(claimed)}, sent ${String(sent)}`);
      for (const failure of failures) {
        console.log(`  failure ${failure.replace(/[0-9a-f-]{36}/, '<id>')}`);
      }
    };
    await run(db, tick, chat);
  } finally {
    globalThis.fetch = realFetch;
    await db.end();
    cluster.stop();
  }
}

async function rows(db: pg.Client, label: string): Promise<void> {
  const { rows: found } = await db.query<Record<string, unknown>>(
    `select coalesce(t.title, n.kind || ' ' || n.fire_key) as name, n.attempts, n.last_error,
            n.sent_at is not null as sent, n.abandoned_at is not null as abandoned
       from notifications n left join items t on t.id = n.item_id order by name`,
  );
  console.log(label);
  for (const row of found) {
    console.log(
      `  row  ${String(row['name'])}: sent=${String(row['sent'])} ` +
        `abandoned=${String(row['abandoned'])} attempts=${String(row['attempts'])} ` +
        `last_error=${String(row['last_error'] ?? '-')}`,
    );
  }
}

function inChat(chat: string[]): void {
  console.log(`\nIn the owner's chat: ${String(chat.length)} message(s)`);
  for (const message of chat) console.log(`  ${message}`);
}

async function digest(): Promise<void> {
  await withWorld('07:00', ['timeout'], async (db, tick, chat) => {
    for (const time of ['07:00', '07:01', '07:06', '07:30']) await tick(time);
    await rows(db, '');
    inChat(chat);
  });
}

async function outcomes(): Promise<void> {
  // A blank DIGEST_TIME: task pings only.
  await withWorld('', [409, 502], async (db, tick, chat) => {
    for (const [title, time] of [
      ['Book flights', '14:58'],
      ['Call the dentist', '14:59'],
      ['Email Sam', '15:00'],
    ]) {
      await db.query(
        `insert into items (title, item_type, due_date, due_time)
           values ($1, 'task', '2031-01-15T00:00:00Z', $2::time)`,
        [title, time],
      );
    }
    for (const time of ['15:00', '15:01', '15:06']) await tick(time);
    await rows(db, '');
    inChat(chat);
  });
}

const section = process.argv[2];
if (section === 'digest') await digest();
else if (section === 'outcomes') await outcomes();
else {
  console.error('usage: harness.ts digest|outcomes');
  process.exitCode = 2;
}
