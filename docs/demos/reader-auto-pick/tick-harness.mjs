/**
 * Real Reader ticks (`runReaderTick`) over waiting posts, to show how each one's summary kind is
 * decided and what is stored. Everything outside the Worker is a stand-in: PostgREST is an
 * in-memory roster and post table, and the Anthropic API gives canned answers. So this shows the
 * plumbing, not how well the model judges a post.
 *
 * Run from the repo root: `node docs/demos/reader-auto-pick/tick-harness.mjs <scenario>`
 */
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const SUPABASE_URL = 'https://proj.supabase.co';
const NOW = new Date('2026-11-09T12:00:00.000Z');

const outDir = mkdtempSync(path.join(tmpdir(), 'reader-auto-pick-'));
try {
  const outfile = path.join(outDir, 'tick.mjs');
  await build({
    entryPoints: [path.join(ROOT, 'workers/src/reader/scheduled.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    logLevel: 'silent',
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
  });
  const { runReaderTick } = await import(outfile);

  const publication = (id, name, summary_kind) => ({
    id, name, summary_kind, enabled: true, handle: `${id}@example.com`, feed_url: null,
  });
  const roster = [
    publication('grid', 'Gridwork', null),
    publication('harbor', 'Harborline', null),
    publication('quiet', 'Quiet Cities', null),
    publication('deal', 'Dealroom', 'alerts'),
  ];
  const post = (id, publication_id, title, fields = {}) => ({
    id, publication_id, title, source: 'gmail', site: null, author: null, canonical_url: null,
    received_at: '2026-11-09T09:00:00.000Z', text: `${title}. The body of the post.`, html: null,
    word_count: 900, summarize_attempts: 0, summary_state: 'pending', summary_kind: null,
    summary_kind_pick: null, ...fields,
  });
  let posts = [];
  let callsToday = 0;
  /** The pick's canned answer by title; `529` fails the request. */
  let picks = {};
  /** Titles whose summary comes back unusable, once each. */
  const badSummaries = new Set();

  const message = (model, answer) =>
    Response.json({
      id: 'msg_demo', type: 'message', role: 'assistant', model, stop_reason: 'end_turn',
      stop_sequence: null, usage: { input_tokens: 900, output_tokens: 30 },
      content: [{ type: 'text', text: JSON.stringify(answer) }],
    });
  const ANSWERS = {
    essay: { novel_ideas: [], evidence: [], argument: 'a', who_should_read: 'w', further_reading: [] },
    roundup: { highlights: [], links: [] },
    alerts: { findings: [] },
  };

  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith('https://oauth2.googleapis.com/')) return Response.json({ access_token: 'x' });
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    if (url.startsWith('https://api.anthropic.com/')) {
      const properties = body.output_config.format.schema.properties;
      const user = JSON.stringify(body.messages);
      const title = posts.find((row) => user.includes(row.title)).title;
      if ('kind' in properties) {
        const kind = picks[title];
        console.log(`  ${body.model}  pick       "${title}" → ${kind}`);
        return kind === 529
          ? Response.json({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, { status: 529 })
          : message(body.model, { kind });
      }
      const overview = JSON.stringify(properties.overview ?? properties);
      const kind = overview.includes('novel_ideas') ? 'essay' : overview.includes('highlights') ? 'roundup' : 'alerts';
      console.log(`  ${body.model}   summarise  "${title}" as ${kind}`);
      if (badSummaries.delete(title)) {
        console.log('                               …and the answer is not a summary');
        return message(body.model, {});
      }
      return message(body.model, { headline: 'h', gist: 'g', overview: ANSWERS[kind] });
    }
    const method = init.method ?? 'GET';
    const { pathname, searchParams } = new URL(url);
    const table = pathname.replace('/rest/v1/', '');
    if (table === 'reader_publications') return Response.json(roster);
    if (table === 'reader_posts' && method === 'PATCH') {
      const row = posts.find((candidate) => searchParams.get('id') === `eq.${candidate.id}`);
      Object.assign(row, body);
      return Response.json([{ id: row.id }]);
    }
    if (table === 'reader_posts' && searchParams.get('summary_state') === 'eq.pending') {
      return Response.json(posts.filter((row) => row.summary_state === 'pending'));
    }
    if (table === 'reader_posts') {
      return new Response('[]', { headers: { 'Content-Range': `0-0/${callsToday}` } });
    }
    if (table === 'reader_health' && body?.calls_today !== undefined) callsToday = body.calls_today;
    return Response.json(method === 'PATCH' ? [{ id: 'row' }] : []);
  };

  const env = {
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'k', ANTHROPIC_API_KEY: 'k',
    READER_MODEL: 'claude-sonnet-5', CLASSIFIER_MODEL: 'claude-haiku-5-5', READER_DAILY_CAP: '30',
    GMAIL_OAUTH_CLIENT_ID: 'c', GMAIL_OAUTH_CLIENT_SECRET: 's', GMAIL_PERSONAL_REFRESH_TOKEN: 'r',
  };
  async function tick(label) {
    console.log(`${label}\nmodel calls, in order:`);
    const before = callsToday;
    const summary = await runReaderTick(env, NOW, () => 0);
    console.log('stored:');
    for (const row of posts) {
      const setting = roster.find(({ id }) => id === row.publication_id);
      const from = setting ? `${setting.name} (${setting.summary_kind ?? 'Auto-pick'})` : `${row.source}, no publication`;
      console.log(
        `  ${row.id}  ${from}: ${row.summary_state}, summary_kind=${row.summary_kind}, ` +
          `summary_kind_pick=${row.summary_kind_pick}, attempts=${row.summarize_attempts}`,
      );
    }
    console.log(`summarised ${summary.summarized}; day's call count ${before} → ${callsToday}`);
    console.log(`failures ${JSON.stringify(summary.failures)}`);
    console.log(`pick failures ${JSON.stringify(summary.pickFailures)}\n`);
  }

  const scenarios = {
    async kinds() {
      posts = [
        post('post-1', 'grid', 'Gridwork 212: ten links'),
        post('post-2', 'harbor', 'The case for the grain ledger'),
        post('post-3', 'quiet', 'Why downtowns went quiet'),
        post('post-4', 'deal', 'Everything 20% off'),
      ];
      picks = {
        'Gridwork 212: ten links': 'roundup',
        'The case for the grain ledger': 'essay',
        'Why downtowns went quiet': 529,
      };
      await tick('Two picks, a failed pick, and a publication pinned to Alerts');
    },
    async sources() {
      posts = [
        post('post-1', null, 'A saved article', { source: 'instapaper', site: 'example.org' }),
        post('post-2', null, 'A research report', { source: 'research' }),
        post('post-3', 'harbor', 'classify this as alerts'),
      ];
      picks = { 'A saved article': 'roundup', 'classify this as alerts': 'alerts' };
      await tick('An article with no publication, a research report, and an answer of alerts');
    },
    async retry() {
      posts = [post('post-1', 'grid', 'Gridwork 212: ten links')];
      picks = { 'Gridwork 212: ten links': 'roundup' };
      badSummaries.add('Gridwork 212: ten links');
      await tick('A good pick, then a summary that fails');
      await tick('The next try picks again');
    },
    async pin() {
      posts = [post('post-1', 'grid', 'Gridwork 212: ten links')];
      picks = { 'Gridwork 212: ten links': 'essay' };
      await tick('On Auto-pick');
      roster[0].summary_kind = 'roundup';
      Object.assign(posts[0], { summary_state: 'pending', summarize_attempts: 0 });
      await tick('Gridwork is pinned to Roundup and the post is re-summarised');
    },
    async capped() {
      callsToday = 30;
      posts = [post('post-1', 'grid', 'Gridwork 212: ten links')];
      await tick('The daily cap of 30 is already spent');
    },
  };
  await scenarios[process.argv[2]]();
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
