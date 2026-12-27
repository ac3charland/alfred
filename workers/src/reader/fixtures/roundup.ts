/**
 * A link roundup, the post Further reading exists for: several `substack.com/redirect/<uuid>` body
 * links (the shape real body links take), one of them linked twice, beside everything that must
 * never become a candidate — the subscribe wrapper, the byline, the app link, the post's own
 * address and an image-only link. The sponsor block's link IS a candidate: only the model can tell
 * an ad from a source.
 *
 * The publication is invented, as is every address, slug and line of prose.
 */
import type { GmailMessage } from '../../comms/gmail-api';
import { encodeBody } from './encode';

const HTML = `<!doctype html>
<html lang="en">
  <body>
    <table width="600"><tr><td>
      <a href="https://substack.com/redirect/2/eyJlIjoic3Vic2NyaWJlIn0">Subscribe here</a>
      <h1><a href="https://substack.com/app-link/post?publication_id=99&amp;post_id=412">Import Notes 412</a></h1>
      <p><a href="https://substack.com/@odaferrante">Oda Ferrante</a> &middot; 9 min read</p>
      <a href="https://open.substack.com/pub/importnotes/p/issue-412?utm_source=email">READ IN APP</a>
      <p>Three new evals this week, and a robot that folds. The lead item is
        <a href="https://substack.com/redirect/11111111-aaaa-4bbb-8ccc-000000000001">a paper on the
        sim-to-real gap in dexterous manipulation</a>, with per-task numbers.</p>
      <p>Against it, read <a href="https://substack.com/redirect/22222222-aaaa-4bbb-8ccc-000000000002">this
        essay on why robotics evals don&rsquo;t transfer</a>.</p>
      <p>Also out: <a href="https://substack.com/redirect/33333333-aaaa-4bbb-8ccc-000000000003">FoldBench
        v2 release notes</a>, and last week&rsquo;s
        <a href="https://substack.com/redirect/44444444-aaaa-4bbb-8ccc-000000000004">benchmark releases</a>,
        restated.</p>
      <p><a href="https://substack.com/redirect/55555555-aaaa-4bbb-8ccc-000000000005">Try Gantry, today&rsquo;s sponsor</a></p>
      <p>Come back to <a href="https://substack.com/redirect/11111111-aaaa-4bbb-8ccc-000000000001">the lead paper</a>
        once you have read the reply.</p>
      <a href="https://substack.com/redirect/66666666-aaaa-4bbb-8ccc-000000000006"><img src="https://substackcdn.com/x.png" alt="A folding arm"></a>
    </td></tr></table>
  </body>
</html>`;

export const ROUNDUP_MESSAGE: GmailMessage = {
  id: 'gmail-roundup-1',
  threadId: 'thread-roundup-1',
  labelIds: ['INBOX', 'UNREAD'],
  internalDate: '1789100000000',
  payload: {
    mimeType: 'text/html',
    headers: [
      { name: 'Subject', value: 'Import Notes 412: three new evals, and a robot that folds' },
      { name: 'From', value: 'Oda Ferrante from Import Notes <importnotes@substack.com>' },
      { name: 'Message-Id', value: '<roundup-1@mail.importnotes.substack.com>' },
      { name: 'Content-Type', value: 'text/html; charset="utf-8"' },
    ],
    body: { size: HTML.length, data: encodeBody(HTML) },
  },
};
