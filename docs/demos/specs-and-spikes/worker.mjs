/**
 * The real Worker (its webhook handler and its Reader tick) over a real, throwaway local Postgres
 * with every migration applied. Three things are stand-ins: a small PostgREST in front of that
 * Postgres, GitHub's file API, and the Anthropic API, whose answer is canned. So this shows what is
 * listed and stored, not how well a model summarises.
 *
 * Run from the repo root: `node docs/demos/specs-and-spikes/worker.mjs <scenario>`
 */
import { build } from 'esbuild';
import { createHash, createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { startCluster } from '../../../database/src/cluster.ts';
import { MIGRATIONS_DIR, applyMigrations, bootstrapSupabase } from '../../../database/src/migrate.ts';

const pg = createRequire(path.resolve('database/package.json'))('pg');
const log = console.log;
const quietly = async (work) => {
  console.log = () => {};
  await work().finally(() => (console.log = log));
};

const outDir = mkdtempSync(path.join(tmpdir(), 'project-docs-'));
const cluster = await startCluster();
const { host, port, user, database } = cluster;
const db = new pg.Client({ host, port, user, database });
await db.connect();

const SECRET = 'not-a-real-secret';
const env = {
  SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', ANTHROPIC_API_KEY: 'k',
  GITHUB_TOKEN: 'k', GITHUB_WEBHOOK_SECRET: SECRET, READER_MODEL: 'reader-model',
  CLASSIFIER_MODEL: 'classifier-model', READER_DAILY_CAP: '30', GMAIL_OAUTH_CLIENT_ID: 'c',
  GMAIL_OAUTH_CLIENT_SECRET: 's', GMAIL_PERSONAL_REFRESH_TOKEN: 'r',
};

/* ── Stand-ins ─────────────────────────────────────────────────────────────── */

/** GitHub's files by path; a missing one is a 503, as in an outage. */
const files = {};
let everyFile;
let waitingPosts = [];
let requests = 0;
let modelCalls = 0;
const ANSWER = {
  gist: 'One every-minute trigger can replace all five, as a thin dispatcher.',
  action_items: [
    { title: 'Spike: can a Worker call itself?', notes: 'Probe a self service binding.' },
    { title: 'Move the five cron jobs behind one dispatcher', notes: 'Only if the probe passes.' },
  ],
};

const OPS = { eq: '=', neq: '<>', lt: '<', gt: '>', gte: '>=', lte: '<=' };
const literal = pg.escapeLiteral;
/** `col.op.value`, `or(…)` and `and(…)` as SQL: the filter grammar the Worker uses. */
function condition(text) {
  const group = /^(or|and)?\((.*)\)$/s.exec(text);
  if (group) {
    const parts = [];
    let depth = 0;
    let start = 0;
    const inner = group[2];
    for (let i = 0; i <= inner.length; i += 1) {
      if (inner[i] === '(') depth += 1;
      if (inner[i] === ')') depth -= 1;
      if (i === inner.length || (inner[i] === ',' && depth === 0)) {
        parts.push(condition(inner.slice(start, i)));
        start = i + 1;
      }
    }
    return `(${parts.join(group[1] === 'or' ? ' or ' : ' and ')})`;
  }
  const [, column, op, value] = /^(\w+)\.(\w+)\.(.*)$/s.exec(text);
  if (op === 'is') return `${column} is ${value}`;
  if (op === 'in') return `${column}::text in (${value.slice(1, -1).split(',').map(literal).join(',')})`;
  return `${column} ${OPS[op]} ${literal(value)}`;
}
function where(params) {
  const parts = [];
  for (const [key, value] of params) {
    if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
    parts.push(key === 'or' || key === 'and' ? condition(`${key}${value}`) : condition(`${key}.${value}`));
  }
  return parts.length === 0 ? 'true' : parts.join(' and ');
}

async function postgrest(url, init) {
  const { pathname, searchParams } = new URL(url);
  const table = pathname.replace('/rest/v1/', '');
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
  const columns = Object.keys(body);
  const values = columns.map((key) =>
    typeof body[key] === 'object' && body[key] !== null ? JSON.stringify(body[key]) : body[key],
  );
  if (table.startsWith('rpc/')) {
    const args = columns.map((key, i) => `${key} => $${i + 1}`).join(', ');
    const { rows } = await db.query(`select to_jsonb(${table.slice(4)}(${args})) as row`, values);
    return Response.json(rows[0].row);
  }
  if (init.method === 'PATCH' && ['project_docs', 'code_items'].includes(table)) {
    const sets = columns.map((key, i) => `${key} = $${i + 1}`).join(', ');
    const { rows } = await db.query(`update ${table} set ${sets} where ${where(searchParams)} returning *`, values);
    return Response.json(rows);
  }
  if (table === 'project_docs' && searchParams.get('select').startsWith('id,kind')) {
    const { rows } = await db.query(
      `select d.*, to_jsonb(p) as project, case when c.item_id is not null then
         to_jsonb(c) || jsonb_build_object('item', to_jsonb(i)) end as story
       from (select * from project_docs where ${where(searchParams)}) d
       join projects p on p.id = d.project_id
       left join code_items c on c.item_id = d.item_id left join items i on i.id = c.item_id
       order by d.landed_at desc nulls last, d.created_at desc, d.id limit 1`,
    );
    return Response.json(rows);
  }
  if (table === 'project_docs') {
    const { rows } = await db.query(`select count(*) from project_docs where ${where(searchParams)}`);
    return new Response('[]', { headers: { 'Content-Range': `0-0/${rows[0].count}` } });
  }
  if (table === 'reader_posts' && searchParams.get('summary_state') === 'eq.pending') return Response.json(waitingPosts);
  if (table === 'reader_posts' && init.method !== 'PATCH') return new Response('[]', { headers: { 'Content-Range': '0-0/0' } });
  return Response.json(init.method === 'PATCH' ? [{ id: 'row' }] : []);
}

globalThis.fetch = async (input, init = {}) => {
  requests += 1;
  const url = input instanceof Request ? input.url : String(input);
  if (url.startsWith('https://oauth2.googleapis.com/')) return Response.json({ access_token: 'x' });
  if (url.startsWith('https://api.github.com/')) {
    if (url.includes('/commits')) {
      return Response.json([{ commit: { committer: { date: '2026-09-29T08:00:00Z' } } }]);
    }
    const name = decodeURIComponent(/contents\/([^?]+)/.exec(url)[1]);
    const text = files[name] ?? everyFile;
    if (text === undefined) return Response.json({ message: 'Unavailable' }, { status: 503 });
    return Response.json({ sha: createHash('sha1').update(text).digest('hex'), encoding: 'base64', content: Buffer.from(text).toString('base64') });
  }
  if (url.startsWith('https://api.anthropic.com/')) {
    modelCalls += 1;
    const isDoc = JSON.stringify(JSON.parse(init.body).output_config).includes('action_items');
    return Response.json({
      id: 'msg_demo', type: 'message', role: 'assistant', model: 'reader-model', stop_reason: 'end_turn',
      stop_sequence: null, usage: { input_tokens: 9000, output_tokens: 300 },
      content: [{ type: 'text', text: JSON.stringify(isDoc ? ANSWER : {}) }],
    });
  }
  return postgrest(url, init);
};

/* ── The Worker, driven ────────────────────────────────────────────────────── */

const bundle = async (entry) => {
  const outfile = path.join(outDir, `${path.basename(entry, '.ts')}.mjs`);
  await build({
    entryPoints: [path.resolve(entry)], bundle: true, format: 'esm', platform: 'node', outfile,
    logLevel: 'silent', external: ['cloudflare:*'],
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
  return import(outfile);
};

let worker;
let runReaderTick;
let clock = Date.parse('2026-12-20T09:00:00Z');

const PRS = {
  506: { phase: 'refinement', ref: 'ALF-1', file: 'docs/specs/ALF-1.html', head: 'claude/spec' },
  507: { phase: 'spike', ref: 'ALF-2', file: 'docs/spikes/ALF-2.html', head: 'claude/spike' },
};

/** Deliver one signed `pull_request` webhook, and wait for the work it leaves running. */
async function deliver(number, action, { merged = false, fork = false, at = (clock += 60_000) } = {}) {
  const { phase, ref, file, head } = PRS[number];
  const stamp = new Date(at).toISOString();
  const payload = JSON.stringify({
    action,
    repository: { full_name: 'ac3charland/alfred' },
    pull_request: {
      number, html_url: `https://github.com/ac3charland/alfred/pull/${number}`, merged,
      state: action === 'closed' ? 'closed' : 'open', updated_at: stamp, created_at: stamp,
      merged_at: merged ? stamp : null, merge_commit_sha: merged ? 'fed789' : null,
      body: `\`\`\`alfred\nalfred-ticket: ${ref}\nphase: ${phase}\nspec-path: ${file}\n\`\`\`\nhttps://claude.ai/code/session_0${number}`,
      head: { ref: head, sha: 'abc123', repo: { full_name: fork ? 'someone-else/alfred' : 'ac3charland/alfred' } },
      base: { ref: 'main', sha: 'def456', repo: { full_name: 'ac3charland/alfred' } },
    },
  });
  const waiting = [];
  const response = await worker.fetch(
    new Request('https://worker.example/github/webhook', {
      method: 'POST', body: payload,
      headers: {
        'X-GitHub-Event': 'pull_request',
        'X-Hub-Signature-256': `sha256=${createHmac('sha256', SECRET).update(payload).digest('hex')}`,
      },
    }),
    env,
    { waitUntil: (work) => waiting.push(work), passThroughOnException() {} },
  );
  await Promise.all(waiting);
  return response.status;
}

async function show(label) {
  log(`\n${label}`);
  const { rows } = await db.query(
    `select c.ref, d.*, c.factory_state, coalesce(d.body, c.spec_markdown) as text
     from project_docs d join code_items c using (item_id) where c.ref in ('ALF-1', 'ALF-2') order by c.ref`,
  );
  if (rows.length === 0) log('  (no row)');
  for (const row of rows) {
    const text = (row.text ?? '').replaceAll(/<[^>]+>/g, ' ').replaceAll(/\s+/g, ' ').trim();
    log(`  ${row.ref} ${row.kind}: ${row.state}, ${row.read_at === null ? 'not marked read' : 'marked read'}, updated badge ${row.updated_since_seen ? 'on' : 'off'}; story ${row.factory_state}`);
    log(`    text: ${text === '' ? `(none stored; needs_fetch=${row.needs_fetch})` : text}`);
    log(`    summary: ${row.summary_state}, gist: ${row.gist ?? '(none)'}, ${row.action_items.length} action items`);
  }
}

async function tick(label) {
  requests = 0;
  modelCalls = 0;
  const summary = await runReaderTick(env, new Date((clock += 60_000)), () => 0);
  log(`\n${label}\n  documents: ${JSON.stringify(summary.docs)}\n  model calls ${modelCalls}, requests in all ${requests}`);
}

/** What the browser writes: opening a document, and marking it read. */
const open = () => db.query('update project_docs set seen_at = now(), updated_since_seen = false');
const markRead = () => db.query('update project_docs set read_at = now(), seen_at = now(), updated_since_seen = false');

async function story(ref, title, state, specPath) {
  const item = await db.query(`insert into items (title, raw_capture, item_type) values ($1, $1, 'code') returning id`, [title]);
  await db.query(
    `insert into code_items (item_id, project_id, epic_id, ref, ref_number, factory_state, spec_path)
     select $1, e.project_id, e.id, $2::text, split_part($2::text, '-', 2)::int, $3, $4
     from epics e join projects p on p.id = e.project_id where p.key = split_part($2::text, '-', 1)`,
    [item.rows[0].id, ref, state, specPath],
  );
}

const spec = (change, text) => `<p id="change">${change}</p><p>${text}</p>`;
const scenarios = {
  async review() {
    files['docs/specs/ALF-1.html'] = spec('Lists fit the phone.', 'First draft.');
    await deliver(506, 'opened');
    await show('The spec PR opens');
    await deliver(506, 'edited');
    await open();
    await show('A description edit, then you open the spec');
    files['docs/specs/ALF-1.html'] = spec('Lists fit the phone.', 'Second draft.');
    const pushedAt = (clock += 60_000);
    await deliver(506, 'synchronize', { at: pushedAt });
    await show('A push changes the spec');
    await markRead();
    await deliver(506, 'synchronize');
    await show('You mark it read, and a push leaves the spec alone');
    files['docs/specs/ALF-1.html'] = spec('Lists fit the phone.', 'Fourth draft.');
    const fourthAt = (clock += 120_000);
    await deliver(506, 'synchronize', { at: fourthAt });
    await show('Still marked read, a push changes the spec: unread again');
    files['docs/specs/ALF-1.html'] = spec('Lists fit the phone.', 'Third draft.');
    await deliver(506, 'synchronize', { at: fourthAt - 60_000 });
    await show('The push before it arrives late: ignored');
    files['docs/specs/ALF-1.html'] = spec('Lists fit the phone.', 'Fourth draft.');
    await markRead();
    await deliver(506, 'closed');
    await show('The PR closes unmerged');
    await deliver(506, 'reopened');
    await show('…and reopens');
    await deliver(506, 'closed', { merged: true });
    await show('The PR merges: still marked read');
    await deliver(506, 'closed', { merged: true, at: clock });
    files['docs/specs/ALF-1.html'] = spec('Lists fit the phone.', 'A stale draft.');
    await deliver(506, 'synchronize', { at: pushedAt });
    await show('The merge is delivered again, then an old push arrives late');
  },
  async findings() {
    files['docs/spikes/ALF-2.html'] = '<h1>Consolidate the cron triggers</h1><p>First findings.</p>';
    await deliver(507, 'opened');
    await show('The spike PR opens');
    await deliver(507, 'closed', { merged: true });
    await show('…and merges');
    await tick('The next Reader tick');
    await show('After it');
    await markRead();
    files['docs/spikes/ALF-2.html'] = '<h1>Consolidate the cron triggers</h1><p>Corrected findings.</p>';
    await deliver(507, 'closed', { merged: true });
    await show('You mark it read, then a corrected version merges');
    await tick('The next tick');
    await show('After it');
  },
  async outage() {
    log('\nGitHub returns 503 for the file while the spec PR opens and merges.');
    await deliver(506, 'opened');
    await deliver(506, 'closed', { merged: true });
    await show('The row lands with no text');
    files['docs/specs/ALF-1.html'] = spec('Lists fit the phone.', 'The approved text.');
    await tick('GitHub is back, and the next tick runs');
    await show('After it: a spec, so no model call');
    await deliver(507, 'closed', { merged: true, fork: true });
    const { rows } = await db.query(`select count(*)::int from project_docs d join code_items c using (item_id) where c.ref = 'ALF-2'`);
    log(`\nA fork's PR with a valid alfred block merges: ${rows[0].count} rows for ALF-2`);
  },
  async send() {
    files['docs/spikes/ALF-2.html'] = '<p>Findings.</p>';
    await deliver(507, 'closed', { merged: true });
    await tick('A tick summarises the findings');
    const { rows } = await db.query('select id from project_docs');
    const send = (client) =>
      client.query('select send_doc_action_items($1, $2)', [rows[0].id, [ANSWER.action_items[0].title]]);
    const other = new pg.Client({ host, port, user, database });
    await other.connect();
    await Promise.all([send(db), send(other)]);
    await send(other);
    await other.end();
    const items = await db.query(
      `select title, item_type, source_url, notes from items where title = $1`, [ANSWER.action_items[0].title],
    );
    log(`\nOne action item, sent from two connections at once and then resent: ${items.rows.length} Inbox item`);
    for (const row of items.rows) log(JSON.stringify(row, undefined, 2).replaceAll(/^/gm, '  '));
  },
  async limits() {
    files['docs/spikes/ALF-2.html'] = '<p>Findings.</p>';
    await deliver(507, 'closed', { merged: true });
    const post = (id) => ({
      id, publication_id: null, title: id, source: 'instapaper', site: null, author: null,
      canonical_url: null, received_at: '2026-12-20T09:00:00Z', text: 'A post.', html: null, word_count: 9,
      summarize_attempts: 0, summary_state: 'pending', summary_kind: 'essay', summary_kind_pick: null,
    });
    waitingPosts = [1, 2, 3, 4, 5].map((n) => post(`post-${n}`));
    await tick('A full queue of newsletters');
    waitingPosts = [];
    await db.query(
      `insert into project_docs (project_id, kind, path, title, summary_state, model_called_at, landed_at, sha, body)
       select p.id, 'spike', 'docs/x-' || n || '.md', 'x', 'done', '2026-12-20T01:00:00Z', now(), 's', 'b'
       from projects p, generate_series(1, 20) n where p.key = 'ALF'`,
    );
    await tick('Twenty documents already summarised today');
    await db.query(`update project_docs set model_called_at = '2026-12-19T23:00:00Z' where model_called_at is not null`);
    await tick('…but yesterday');
  },
  async seed() {
    const { rows } = await db.query(
      `select p.name as project, coalesce(c.ref, d.title) as doc, c.factory_state, d.kind, d.state, d.read_at
       from project_docs d join projects p on p.id = d.project_id left join code_items c using (item_id)
       order by p.name, c.ref_number nulls last, d.title`,
    );
    log('\nListed when the migration runs:');
    for (const row of rows) log(`  ${row.project}: ${row.kind} ${row.doc}${row.factory_state ? ` (${row.factory_state})` : ''}, ${row.read_at === null ? 'unread' : 'read'}`);
    let ticks = 0;
    for (; ; ticks += 1) {
      const { docs } = await runReaderTick(env, new Date((clock += 60_000)), () => 0);
      if ('skipped' in docs) break;
    }
    const done = await db.query(
      `select d.kind, d.summary_state, count(*)::int, bool_and(d.landed_at is not null) as dated,
         bool_and(coalesce(d.body, c.spec_markdown) is not null) as has_text
       from project_docs d left join code_items c using (item_id) group by 1, 2 order by 1`,
    );
    log(`\nAfter ${ticks} ticks, one document each:`);
    for (const row of done.rows) log(`  ${row.count} ${row.kind}: summary ${row.summary_state}, dated ${row.dated}, text stored ${row.has_text}`);
  },
};

const NEW = /0064_project_docs\.sql$/;
try {
  await quietly(async () => {
    await bootstrapSupabase(db);
    await applyMigrations(db, MIGRATIONS_DIR, (file) => !NEW.test(file));
  });
  await db.query(`insert into projects (name, key, repo_owner, repo_name) values ('alfred', 'ALF', 'ac3charland', 'alfred'), ('harbor', 'HBR', 'ac3charland', 'harbor')`);
  await db.query(`insert into epics (project_id, ref_number, ref, name) select id, 900, key || '-900', 'An epic' from projects`);
  const name = process.argv[2];
  if (name === 'seed') {
    log('Stories before it:');
    for (const [ref, title, state, file] of [
      ['ALF-1', 'Spec, ready to build', 'ready_for_dev', 'docs/specs/ALF-1.html'],
      ['ALF-2', 'Spike: finished', 'done', 'docs/spikes/ALF-2.html'],
      ['ALF-3', 'Spec, already built', 'done', 'docs/specs/ALF-3.html'],
      ['ALF-4', 'Spec, being built', 'in_development', 'docs/specs/ALF-4.html'],
      ['ALF-5', 'No spec yet', 'needs_refinement', null],
      ['HBR-1', 'Spike: finished elsewhere', 'done', 'docs/spikes/HBR-1.html'],
    ]) {
      await story(ref, title, state, file);
      log(`  ${ref} ${title}: ${state}, ${file ?? 'no document'}`);
    }
    everyFile = '<p>The document.</p>';
  } else {
    await story('ALF-1', 'Make the epic picker mobile-friendly', 'in_refinement', null);
    await story('ALF-2', 'Spike: Consolidate the cron triggers', 'in_development', null);
  }
  await quietly(() => applyMigrations(db, MIGRATIONS_DIR, (file) => NEW.test(file)));
  if (name !== 'seed') await db.query('delete from project_docs');
  await quietly(async () => {
    worker = (await bundle('workers/src/index.ts')).default;
    ({ runReaderTick } = await bundle('workers/src/reader/scheduled.ts'));
  });
  for (const level of ['info', 'warn', 'error']) console[level] = () => {};
  await scenarios[name]();
} finally {
  await db.end();
  await cluster.stop?.();
  rmSync(outDir, { recursive: true, force: true });
}
