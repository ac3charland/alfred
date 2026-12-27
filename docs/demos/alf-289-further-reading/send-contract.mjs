#!/usr/bin/env node
/**
 * POST /api/reader/posts/:id/further-reading against the real Next app booted by `with-app.sh`:
 * a Send to Reader, a Send to Instapaper, a repeat of an already-sent link, and the row's marks.
 *
 * REAL: the route handler, its Instapaper signing, `@supabase/ssr` sign-in and cookies, the
 * append RPC as the mock implements it. STOOD UP LOCALLY: Supabase and Instapaper, both the E2E
 * harness's in-memory mock. Output is deterministic: ids and URLs are literals.
 */
import process from 'node:process';

import { createServerClient } from '@supabase/ssr';

const APP = process.env.APP_URL;
const MOCK = process.env.MOCK_URL;

const jar = new Map();
const auth = createServerClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => {
        for (const { name, value } of list) jar.set(name, value);
      },
    },
  },
);
const { error } = await auth.auth.signInWithPassword({
  email: 'demo@alfred.test',
  password: 'demo-password-123',
});
if (error) throw error;
const COOKIE = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');

const POST_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbf1';
const PUBLICATION_ID = '99999999-9999-4999-8999-999999999998';
const PAPER = 'https://example.org/papers/sim-to-real-dexterous-manipulation';
const ESSAY = 'https://example.net/essays/why-robotics-evals-dont-transfer';
const NOTES = 'https://example.com/foldbench/v2-release-notes';

await fetch(`${MOCK}/__mock__/reset`, { method: 'POST' });
const seeded = await fetch(`${MOCK}/__mock__/seed`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    readerPublications: [
      { id: PUBLICATION_ID, handle: 'importai@substack.com', name: 'Import AI', source: 'owner' },
    ],
    readerPosts: [
      {
        id: POST_ID,
        publication_id: PUBLICATION_ID,
        title: 'Import AI 412: three new evals, and a robot that folds',
        received_at: '2026-09-16T12:00:00.000Z',
        summary_state: 'done',
        gist: 'Roundup issue. Worth the links more than the issue.',
        overview: {
          novel_ideas: [],
          evidence: [],
          argument: 'A roundup.',
          who_should_read: 'Robotics readers.',
          further_reading: [
            { url: PAPER, title: 'The sim-to-real gap in dexterous manipulation', note: 'The paper behind the lead item.' },
            { url: ESSAY, title: 'Why most robotics evals don’t transfer', note: 'The essay the issue argues with.' },
            { url: NOTES, title: 'FoldBench v2 release notes', note: 'The eval itself.' },
          ],
        },
      },
    ],
  }),
});
if (!seeded.ok) throw new Error(`seed failed: ${String(seeded.status)}`);

async function send(destination, urls) {
  const response = await fetch(`${APP}/api/reader/posts/${POST_ID}/further-reading`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: COOKIE },
    body: JSON.stringify({ destination, urls }),
  });
  const body = await response.json();
  console.log(`POST further-reading ${JSON.stringify({ destination, urls })}`);
  console.log(`  → ${String(response.status)}`);
  if (body.post !== undefined) {
    console.log(`  attempted ${String(body.attempted)} · unsent ${JSON.stringify(body.unsent)}`);
    console.log(`  further_sent_reader     ${JSON.stringify(body.post.further_sent_reader)}`);
    console.log(`  further_sent_instapaper ${JSON.stringify(body.post.further_sent_instapaper)}`);
  } else {
    console.log(`  ${JSON.stringify(body)}`);
  }
}

async function saves() {
  const state = await (await fetch(`${MOCK}/__mock__/state`)).json();
  return state.instapaperRequests.map((sent) => sent.params);
}

console.log('— Send to Reader: two links —');
await send('reader', [PAPER, NOTES]);
console.log('\n— Send to Instapaper: one link —');
await send('instapaper', [ESSAY]);
console.log('\n— A repeat of a link already in the Reader: nothing is saved again —');
await send('instapaper', [PAPER]);
console.log('\n— What the stand-in Instapaper was sent, in order —');
for (const form of await saves()) console.log(`  ${JSON.stringify(form)}`);
