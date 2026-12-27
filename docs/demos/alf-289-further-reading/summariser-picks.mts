/**
 * The summariser's further-reading path over the committed roundup fixture, with no key and no
 * network: what the model is shown (the inline [n] markers and the links block), then what is
 * stored for a model answer — hand-written here, since no suite or demo may call the model — that
 * picks two real links, one twice, and one number the post doesn't have.
 *
 *   node --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-289-further-reading/summariser-picks.mts
 */
import { extractPost } from '../../../workers/src/reader/extract.ts';
import { ROUNDUP_MESSAGE } from '../../../workers/src/reader/fixtures/index.ts';
import { READER_PROMPT_VERSION, buildReaderRequest } from '../../../workers/src/reader/prompt.ts';
import { normalizeReaderSummary } from '../../../workers/src/reader/schema.ts';

const post = extractPost(ROUNDUP_MESSAGE, { name: 'Tidewater Weekly' });
const request = buildReaderRequest({
  publication: 'Tidewater Weekly',
  title: post.title,
  receivedAt: post.received_at,
  wordCount: post.word_count,
  text: post.text,
  ...(post.html === undefined ? {} : { html: post.html }),
  ...(post.canonical_url === undefined ? {} : { canonicalUrl: post.canonical_url }),
});

console.log(`prompt version ${String(READER_PROMPT_VERSION)}`);
console.log('\n— the post text, lines carrying a link marker —');
const body = request.user.split('--- post text ---\n')[1]?.split('\n\n--- links ---\n')[0] ?? '';
for (const line of body.split('\n')) if (/\[\d+]/.test(line)) console.log(`  ${line}`);
console.log('\n— the links block —');
console.log(request.user.split('\n\n--- links ---\n')[1]);

const answer = {
  headline: 'A quiet week of port links',
  gist: 'A short roundup; the scheduling paper is the one worth reading.',
  overview: {
    novel_ideas: [],
    evidence: [],
    argument: 'The roundup points to one paper and one reply.',
    who_should_read: 'Anyone following open port telemetry.',
    further_reading: [
      { link: 2, title: 'Open data, closed margins', note: 'The best case against the paper.' },
      { link: 99, title: 'An invented link', note: 'Not a number the post has.' },
      { link: 1, title: 'Queueing without a harbour master', note: 'The paper the roundup leads with.' },
      { link: 1, title: 'The same paper again', note: 'A repeat pick.' },
    ],
  },
};
console.log('\n— the model picks (hand-written) —');
for (const pick of answer.overview.further_reading) console.log(`  link ${String(pick.link)}: ${pick.title}`);
console.log('\n— stored as overview.further_reading —');
const stored = normalizeReaderSummary(answer, request.links).overview.further_reading ?? [];
for (const item of stored) console.log(`  ${item.title} — ${item.note}\n    ${item.url}`);
