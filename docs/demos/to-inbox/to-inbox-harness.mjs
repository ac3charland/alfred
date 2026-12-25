#!/usr/bin/env node
/**
 * The To Inbox leg end to end: the REAL Worker `scheduled` handler (bundled from
 * `workers/src/index.ts`, unmodified) fired on the every-minute cron, against a REAL throwaway
 * Postgres with every committed migration applied. Prints what the handler logged, what the Inbox
 * and Instapaper hold afterwards, and the health columns it left.
 *
 *   node docs/demos/to-inbox/to-inbox-harness.mjs <journey | nothing | edges | failures | skipped>
 *
 * REAL: the dispatch, minute gate and budget check; the leg, its Instapaper client and OAuth
 * signer; `capture_instapaper_todos`, the ledger, `items` and `reader_health`. STUBBED:
 * Instapaper (folders and highlights in memory), Telegram, and PostgREST, whose four calls are
 * translated to the SQL they stand for, run as `service_role`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';
import pg from 'pg';

import { startCluster } from '../../../database/src/cluster.ts';
import { applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = mkdtempSync(path.join(tmpdir(), 'to-inbox-'));
await build({
  entryPoints: [path.join(ROOT, 'workers/src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: path.join(out, 'worker.mjs'),
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'silent',
});
const { default: worker, NOTIFY_CRON } = await import(
  pathToFileURL(path.join(out, 'worker.mjs')).href
);
rmSync(out, { recursive: true, force: true });

const print = console.log.bind(console);
const ENV = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  CLASSIFIER_TIMEZONE: 'America/Chicago',
  ALFRED_APP_URL: 'https://alfred.example',
  TELEGRAM_BOT_TOKEN: 'demo',
  TELEGRAM_CHAT_ID: '1',
  INSTAPAPER_CONSUMER_KEY: 'ck',
  INSTAPAPER_CONSUMER_SECRET: 'cs',
  INSTAPAPER_ACCESS_TOKEN: 'tk',
  INSTAPAPER_ACCESS_TOKEN_SECRET: 'ts',
};

const cluster = await startCluster();
const db = new pg.Client({
  host: cluster.host,
  port: cluster.port,
  user: cluster.user,
  database: cluster.database,
});

// ── Instapaper, in memory ───────────────────────────────────────────────────
let folders;
let articles;
/** Replaces one Instapaper call's answer: `{ 'bookmarks/list': () => Response }`. */
let broken;
let calls;
let pings;

function reset() {
  folders = { 'To Reader': 1, 'To Inbox': 2, Reference: 3 };
  articles = [];
  broken = {};
  calls = 0;
  pings = [];
}
reset();

const habits = () => ({
  id: 501,
  folder: 'To Inbox',
  url: 'https://example.com/why-habits-stick',
  title: 'Why Habits Stick',
  highlights: [
    [9001, 'A cue you already obey beats a reminder you have to set.', 'TODO email Sam about the habit study by Friday'],
    [9002, 'Audit every recurring reminder you ignore, and delete it.', 'TODO'],
    [9003, 'Motivation follows action.', 'nice line'],
    [9004, 'Habits are cheap.', null],
  ],
});

function instapaper(call, form) {
  if (broken[call] !== undefined) return broken[call]();
  if (call === 'folders/list') {
    return Response.json(
      Object.entries(folders).map(([title, id]) => ({ type: 'folder', folder_id: id, title })),
    );
  }
  if (call === 'bookmarks/list') {
    const listed = articles.filter((article) => folders[article.folder] === Number(form.folder_id));
    return Response.json({
      bookmarks: listed.map(({ id, url, title }) => ({ bookmark_id: id, url, title, time: id })),
      highlights: listed.flatMap(({ id, highlights }) =>
        highlights.map(([highlight_id, text, note]) => ({
          highlight_id,
          bookmark_id: id,
          text,
          note,
          position: 0,
          time: highlight_id,
        })),
      ),
    });
  }
  if (call === 'bookmarks/move') {
    const article = articles.find(({ id }) => id === Number(form.bookmark_id));
    article.folder = Object.keys(folders).find((name) => folders[name] === Number(form.folder_id));
    return Response.json([{ type: 'bookmark', bookmark_id: article.id }]);
  }
  throw new Error(`unexpected Instapaper call ${call}`);
}

// ── PostgREST's four calls, as the SQL they stand for ───────────────────────
async function database(url, body) {
  if (url.pathname.endsWith('/rpc/claim_notifications')) return Response.json(pings);
  if (url.pathname.endsWith('/notifications')) return Response.json([{}]);
  await db.query('set role service_role');
  try {
    if (url.pathname.endsWith('/rpc/capture_instapaper_todos')) {
      const { rows } = await db.query('select capture_instapaper_todos($1, $2::jsonb) as n', [
        body.p_bookmark_id,
        JSON.stringify(body.p_todos),
      ]);
      return Response.json(rows[0].n);
    }
    if (url.pathname.endsWith('/instapaper_todos')) {
      const ids = url.searchParams.get('highlight_id').match(/\d+/g).map(Number);
      const { rows } = await db.query(
        'select highlight_id from instapaper_todos where highlight_id = any ($1::bigint[])',
        [ids],
      );
      return Response.json(rows.map((row) => ({ highlight_id: Number(row.highlight_id) })));
    }
    if (url.pathname.endsWith('/reader_health')) {
      const columns = Object.keys(body);
      await db.query(
        `update reader_health set ${columns.map((name, i) => `${name} = $${i + 1}`).join(', ')} where id = 1`,
        Object.values(body),
      );
      return Response.json([{}]);
    }
  } finally {
    await db.query('reset role');
  }
  throw new Error(`unexpected database call ${url.pathname}`);
}

globalThis.fetch = async (input, init = {}) => {
  calls += 1;
  const url = new URL(input);
  if (url.hostname === 'www.instapaper.com') {
    const form = Object.fromEntries(new URLSearchParams(init.body));
    return instapaper(url.pathname.replace(/^\/api\/1(\.1)?\//, ''), form);
  }
  if (url.hostname === 'api.telegram.org') {
    return Response.json({ ok: true, result: { message_id: 1 } });
  }
  return database(url, init.body === undefined ? undefined : JSON.parse(init.body));
};

// ── Driving and printing ────────────────────────────────────────────────────
for (const level of ['log', 'warn', 'error']) {
  console[level] = (...args) => print(`  ${args.map(String).join(' ')}`);
}

async function minute(value, env = ENV) {
  calls = 0;
  print(`12:${String(value).padStart(2, '0')}`);
  const scheduledTime = Date.UTC(2026, 11, 24, 12, value);
  await worker.scheduled({ cron: NOTIFY_CRON, scheduledTime }, env, {});
  print(`  (${String(calls)} subrequests)`);
}

const indent = (text) => text.split('\n').map((line) => `      ${line}`).join('\n');

async function inbox({ full = false } = {}) {
  const { rows } = await db.query(
    `select title, notes, source_url, raw_capture, item_type, status from items
      order by created_at desc`,
  );
  print(`Items (${String(rows.length)})`);
  for (const row of rows) {
    print(`  • ${row.title}   [${row.item_type}, ${row.status}]`);
    if (!full) continue;
    print(`    notes\n${indent(row.notes)}`);
    print(`    source_url   ${row.source_url ?? '(none)'}`);
    print(`    raw_capture  ${row.raw_capture}`);
  }
}

function where() {
  for (const { title, folder } of articles) print(`Instapaper: “${title}” is in ${folder}`);
}

async function health() {
  const { rows } = await db.query(
    `select to_inbox_last_error as error,
            to_inbox_last_success_at > coalesce(to_inbox_last_error_at, '-infinity') as ok
       from reader_health where id = 1`,
  );
  const [{ ok, error }] = rows;
  print(`Health: ${ok === true ? 'clean' : `erroring — ${error}`}`);
}

async function wipe() {
  reset();
  await db.query('delete from items');
  await db.query('delete from instapaper_todos');
  await db.query(
    'update reader_health set to_inbox_last_success_at = null, to_inbox_last_error = null, to_inbox_last_error_at = null',
  );
}

const sections = {
  async journey() {
    print('— the article is moved into To Inbox');
    articles = [habits()];
    for (const value of [1, 2]) await minute(value);
    await inbox({ full: true });
    where();
    for (const value of [3, 7]) await minute(value);
    where();
    await health();

    print('\n— one item is completed, the other deleted; a TODO is added and the article moved back');
    await db.query(
      `update items set item_type = 'task', status = 'completed', completed_at = now() where title like 'Email Sam%'`,
    );
    await db.query(`delete from items where title like 'Audit%'`);
    articles[0].folder = 'To Inbox';
    articles[0].highlights.push([9005, 'Stack the new on the old.', 'todo: try this with the piano']);
    for (const value of [12, 17]) await minute(value);
    await inbox();
    where();
  },
  async nothing() {
    articles = [{ ...habits(), highlights: [[9101, 'A passage.', 'TO DO email Sam']] }];
    for (const value of [2, 7]) await minute(value);
    await inbox();
    where();
    await health();
  },
  async edges() {
    articles = [
      {
        id: 601,
        folder: 'To Inbox',
        url: 'instapaper://private-content/601',
        title: 'An emailed article',
        highlights: [
          [9201, `<script>alert('hi')</script> 😀 \u0000${'long '.repeat(2000)}`, 'TODO — buy it\nthe blue one'],
        ],
      },
    ];
    await minute(2);
    const { rows } = await db.query('select title, source_url, notes from items');
    const [{ title, source_url: link, notes }] = rows;
    print(`title       ${title}`);
    print(`source_url  ${link ?? '(none)'}`);
    const [later, passage, origin] = notes.split('\n\n');
    print(`notes       ${later}`);
    print(`            ${passage.slice(0, 60)}… (${String(passage.length - 2)} characters quoted)`);
    print(`            ${origin}`);
  },
  async failures() {
    print('— there is no Reference folder');
    articles = [habits()];
    delete folders.Reference;
    for (const value of [2, 7, 12]) await minute(value);
    await inbox();
    where();
    await health();
    print('\n— the folder is made');
    folders.Reference = 3;
    await minute(17);
    where();
    await health();

    await wipe();
    print('\n— there is no To Inbox folder');
    delete folders['To Inbox'];
    await minute(2);
    await health();

    for (const [label, call, answer] of [
      ['Instapaper rejects the credentials', 'folders/list', () => new Response('no', { status: 401 })],
      ['the listing has no highlights array', 'bookmarks/list', () => Response.json({ bookmarks: [] })],
    ]) {
      await wipe();
      print(`\n— ${label}`);
      articles = [habits()];
      broken[call] = answer;
      await minute(2);
      await inbox();
      await health();
    }
  },
  async skipped() {
    articles = [habits()];
    print('— a burst of 18 pings leaves 13 of the 50 subrequests, one short');
    pings = Array.from({ length: 18 }, (_, n) => ({
      id: `n${String(n)}`,
      kind: 'task_due',
      attempts: 0,
      title: 'A task',
      due_time: '12:02:00',
    }));
    await minute(2);
    print('\n— the next eligible minute is quiet');
    pings = [];
    await minute(7);
    print('\n— without the Instapaper secrets');
    const env = { ...ENV };
    delete env.INSTAPAPER_ACCESS_TOKEN;
    await minute(12, env);
  },
};

try {
  await db.connect();
  await bootstrapSupabase(db);
  await applyMigrations(db);
  await sections[process.argv[2]]();
} finally {
  await db.end();
  cluster.stop();
}
