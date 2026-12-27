#!/usr/bin/env node
/**
 * The Reader tick filling posts the app wrote when their links were sent to the Reader: the REAL
 * `runReaderTick`, bundled from `workers/src/reader/scheduled.ts`, with a `fetch` that plays
 * Instapaper, PostgREST, Google's token endpoint and the model in memory. `now` is pinned.
 *
 *   node docs/demos/alf-342-reader-placeholder/fill-harness.mjs
 *   node docs/demos/alf-342-reader-placeholder/fill-harness.mjs archive-fails
 *
 * `archive-fails` answers the first `bookmarks/archive` of the archived post with a 503, then runs
 * a second tick.
 *
 * The stand-in PostgREST applies the filters that matter here: the retry read's exclusion of a
 * post with no article yet, and the fill's "still waiting" claim.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const out = mkdtempSync(path.join(tmpdir(), 'fill-'));
await build({
  entryPoints: [path.join(ROOT, 'workers/src/reader/scheduled.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: path.join(out, 'scheduled.mjs'),
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'silent',
});
const { runReaderTick } = await import(pathToFileURL(path.join(out, 'scheduled.mjs')).href);
rmSync(out, { recursive: true, force: true });

const NOW = new Date('2026-09-28T15:05:00.000Z');
const ENV = {
  SUPABASE_URL: 'https://proj.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'stand-in',
  GMAIL_OAUTH_CLIENT_ID: 'stand-in',
  GMAIL_OAUTH_CLIENT_SECRET: 'stand-in',
  GMAIL_PERSONAL_REFRESH_TOKEN: 'stand-in',
  ANTHROPIC_API_KEY: 'stand-in',
  READER_MODEL: 'claude-sonnet-5',
  CLASSIFIER_MODEL: 'claude-haiku-4-5',
  READER_DAILY_CAP: '30',
  INSTAPAPER_CONSUMER_KEY: 'stand-in',
  INSTAPAPER_CONSUMER_SECRET: 'stand-in',
  INSTAPAPER_ACCESS_TOKEN: 'stand-in',
  INSTAPAPER_ACCESS_TOKEN_SECRET: 'stand-in',
};
const SUMMARY = {
  headline: 'Simulation oversells dexterity.',
  gist: 'Policies that reach 95% in simulation land at 55–60% on hardware.',
  overview: {
    novel_ideas: [],
    evidence: [],
    argument: 'The gap does not close with scale.',
    who_should_read: 'Robotics people.',
    further_reading: [],
  },
};

/** A post as the send route's insert leaves it. */
const waiting = (id, bookmarkId, title, archivedAt = null) => ({
  id,
  source: 'instapaper',
  instapaper_bookmark_id: bookmarkId,
  title,
  received_at: '2026-09-28T15:01:00.000Z',
  summary_state: 'pending',
  word_count: 0,
  archived_at: archivedAt,
});
const posts = [
  waiting('post-on-list', 11, 'The sim-to-real gap in dexterous manipulation'),
  waiting('post-archived', 12, 'FoldBench v2 release notes', '2026-09-28T15:02:00.000Z'),
];
const calls = [];
const archiveFails = process.argv[2] === 'archive-fails';
/** The bookmarks still in To Reader, and whether #12's one refusal is still to come. */
const inFolder = new Set([11, 12]);
let refusalOwed = archiveFails;
const json = (value, status = 200) => Response.json(value, { status });

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (url.hostname === 'www.instapaper.com') {
    const call = url.pathname.replace(/^\/api\/1(\.1)?\//, '');
    const id = new URLSearchParams(init.body ?? '').get('bookmark_id');
    if (id !== null) calls.push(`Instapaper ${call} #${id}`);
    if (call === 'folders/list') return json([{ type: 'folder', folder_id: 77, title: 'To Reader' }]);
    if (call === 'bookmarks/list') {
      return json({
        highlights: [],
        bookmarks: posts.filter((post) => inFolder.has(post.instapaper_bookmark_id)).map((post, index) => ({
          type: 'bookmark',
          bookmark_id: post.instapaper_bookmark_id,
          url: `https://example.com/${String(index)}`,
          title: post.title,
          time: index,
        })),
      });
    }
    if (call === 'bookmarks/get_text') return new Response('<p>Folding is hard on hardware.</p>');
    if (id === '12' && refusalOwed) {
      refusalOwed = false;
      calls.push('  → 503');
      return new Response('down', { status: 503 });
    }
    inFolder.delete(Number(id));
    return json([{ type: 'bookmark', bookmark_id: Number(id) }]);
  }
  if (url.hostname === 'oauth2.googleapis.com') return json({ access_token: 'x', expires_in: 3600 });
  if (url.hostname === 'api.anthropic.com') {
    const { model } = JSON.parse(init.body);
    const picking = model === ENV.CLASSIFIER_MODEL;
    calls.push(picking ? 'model call (essay or roundup?)' : 'model call (the summary)');
    return json({
      id: 'msg',
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text: JSON.stringify(picking ? { kind: 'essay' } : SUMMARY) }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  }
  const table = url.pathname.replace('/rest/v1/', '');
  const method = init.method ?? 'GET';
  const q = url.searchParams;
  if (table !== 'reader_posts') return json(method === 'PATCH' ? [{ id: 1 }] : []);
  if (method === 'POST') {
    calls.push('INSERT reader_posts');
    return json([{ id: 'post-second' }]);
  }
  if (method === 'PATCH') {
    const body = JSON.parse(init.body);
    const row = posts.find((post) => `eq.${post.id}` === q.get('id'));
    if (q.get('word_count') === 'eq.0' && row.word_count !== 0) return json([]);
    Object.assign(row, body);
    calls.push(`UPDATE ${row.id} (${'text' in body ? 'the article' : 'archived_at' in body ? 'RESTORED to the list' : 'the summary'})`);
    return json([{ id: row.id }]);
  }
  if (q.has('instapaper_bookmark_id')) return json(posts);
  if (q.get('summary_state') === 'eq.pending') {
    const excludes = q.get('and')?.includes('or(source.neq.instapaper,word_count.gt.0)') === true;
    const rows = posts.filter(
      (post) => post.summary_state === 'pending' && (!excludes || post.word_count > 0),
    );
    calls.push(`retry read → ${String(rows.length)} rows`);
    return json(rows);
  }
  return new Response('[]', { headers: { 'Content-Range': '0-0/0' } });
};

const show = (when) => {
  console.log(when);
  for (const post of posts) {
    console.log(
      `  ${post.id}: ${post.summary_state}, ${String(post.word_count)} words, ` +
        `${post.archived_at === null ? 'on the list' : 'archived'}, received ${post.received_at.slice(11, 16)}`,
    );
  }
};
show('before the tick');
for (const tick of archiveFails ? ['first tick', 'second tick'] : ['the tick']) {
  calls.length = 0;
  await runReaderTick(ENV, NOW, () => 0);
  console.log(tick);
  for (const call of calls) console.log(`  ${call}`);
  show(`after ${tick === 'the tick' ? tick : `the ${tick}`}`);
}
