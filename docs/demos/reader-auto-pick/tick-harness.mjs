/**
 * One real Reader tick (`runReaderTick`) over four waiting posts, to show how each one's summary
 * kind is decided and what is stored. Everything outside the Worker is a stand-in: PostgREST is an
 * in-memory roster and four pending rows, and the Anthropic API gives canned answers, one of them
 * a 529 for the failing pick. So this shows the plumbing, not how well the model judges a post.
 *
 * Run from the repo root: `node docs/demos/reader-auto-pick/tick-harness.mjs`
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
  const post = (id, publication_id, title) => ({
    id, publication_id, title, source: 'gmail', site: null, author: null, canonical_url: null,
    received_at: '2026-11-09T09:00:00.000Z', text: `${title}. The body of the post.`, html: null,
    word_count: 900, summarize_attempts: 0,
  });
  const posts = [
    post('post-1', 'grid', 'Gridwork 212: ten links'),
    post('post-2', 'harbor', 'The case for the grain ledger'),
    post('post-3', 'quiet', 'Why downtowns went quiet'),
    post('post-4', 'deal', 'Everything 20% off'),
  ];
  const cannedPicks = { 'Gridwork 212: ten links': 'roundup', 'The case for the grain ledger': 'essay' };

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
        const kind = cannedPicks[title];
        console.log(`  ${body.model}  pick       "${title}" → ${kind ?? '529 overloaded'}`);
        return kind === undefined
          ? Response.json({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, { status: 529 })
          : message(body.model, { kind });
      }
      const overview = JSON.stringify(properties.overview ?? properties);
      const kind = overview.includes('novel_ideas') ? 'essay' : overview.includes('highlights') ? 'roundup' : 'alerts';
      console.log(`  ${body.model}   summarise  "${title}" as ${kind}`);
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
    if (table === 'reader_posts' && searchParams.get('summary_state') === 'eq.pending') return Response.json(posts);
    if (table === 'reader_posts') return new Response('[]', { headers: { 'Content-Range': '0-0/0' } });
    return Response.json(method === 'PATCH' ? [{ id: 'row' }] : []);
  };

  console.log('model calls, in order:');
  const summary = await runReaderTick(
    {
      SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'k', ANTHROPIC_API_KEY: 'k',
      READER_MODEL: 'claude-sonnet-5', CLASSIFIER_MODEL: 'claude-haiku-5-5', READER_DAILY_CAP: '30',
      GMAIL_OAUTH_CLIENT_ID: 'c', GMAIL_OAUTH_CLIENT_SECRET: 's', GMAIL_PERSONAL_REFRESH_TOKEN: 'r',
    },
    NOW,
    () => 0,
  );
  console.log('\nstored:');
  for (const row of posts) {
    const setting = roster.find(({ id }) => id === row.publication_id);
    console.log(
      `  ${row.id}  ${setting.name} (${setting.summary_kind ?? 'Auto-pick'}): ` +
        `${row.summary_state}, summary_kind=${row.summary_kind}, summary_kind_pick=${row.summary_kind_pick}`,
    );
  }
  console.log(`\nsummarised ${summary.summarized}; failures ${JSON.stringify(summary.failures)}`);
  console.log(`pick failures ${JSON.stringify(summary.pickFailures)}`);
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
