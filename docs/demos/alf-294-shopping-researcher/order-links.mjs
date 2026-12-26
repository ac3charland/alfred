// Follows a shopping report's order links from delivery to the summariser. Run it through
// docs/demos/alf-298-research/with-app.sh, which boots the app:
//
//   docs/demos/alf-298-research/with-app.sh docs/demos/alf-294-shopping-researcher/order-links.mjs
//
// It PUTs report.md (a hand-written sample in the shopping shape, with placeholder products and
// shops) to the delivery route, reads back the HTML alfred stored, and builds the Worker's own
// summary request from it. No model call.
import { readFileSync } from 'node:fs';

const { APP_URL, MOCK_URL, RESEARCH_DELIVERY_KEY } = process.env;
const POST_ID = '5e5e5e5e-5e5e-4e5e-8e5e-5e5e5e5e5e5e';
const report = readFileSync(new URL('report.md', import.meta.url), 'utf8');
const title = 'Best desk lamp under $100';

await fetch(`${MOCK_URL}/__mock__/seed`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    readerPosts: [
      { id: POST_ID, source: 'research', title, research_brief: title, research_state: 'researching', research_attempts: 1 },
    ],
  }),
});
const response = await fetch(`${APP_URL}/api/reader/research/${POST_ID}`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RESEARCH_DELIVERY_KEY}` },
  body: JSON.stringify({ report }),
});
console.log(`delivered → ${response.status}`);

const { readerPosts } = await (await fetch(`${MOCK_URL}/__mock__/state`)).json();
const post = readerPosts.find((row) => row.id === POST_ID);

await import('../../../workers/scripts/ts-resolve.mjs');
const { buildReaderRequest, RESEARCH_PUBLICATION, RESEARCH_AUTHOR } = await import('../../../workers/src/reader/prompt.ts');
const request = buildReaderRequest({
  kind: 'essay',
  publication: RESEARCH_PUBLICATION,
  author: RESEARCH_AUTHOR,
  title,
  receivedAt: '2026-12-24T12:00:00.000Z',
  wordCount: post.word_count,
  text: post.text,
  html: post.html,
});

const section = request.user.split('Where to order\n')[1].split('What I ruled out')[0].trim();
console.log(`\nWhere to order, as the summariser reads it:\n${section}`);
console.log('\nand what each number opens:');
for (const { n, url } of request.links) if (section.includes(`[${n}]`)) console.log(`  [${n}] ${url}`);

// SUMMARY_REQUEST_OUT: also write the whole request, to try it on a model by hand.
if (process.env.SUMMARY_REQUEST_OUT) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(process.env.SUMMARY_REQUEST_OUT, JSON.stringify(request, null, 2));
}
