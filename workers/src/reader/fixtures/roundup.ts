/**
 * A link roundup in the live post template: the case Further reading exists for.
 *
 * Every body link is an opaque `substack.com/redirect/<uuid>` wrapper, which is what real
 * Substack mail carries, so nothing about a link's address says what it points at — only the prose
 * around it does. Around the body sit the links that can never be further reading, in the order the
 * template puts them: the `redirect/2/` chrome wrappers, the app link, the byline, and the post's
 * own `/pub/…/p/…` address. Inside the body are the shapes the numbering has to get right: one
 * link repeated (two anchors, one number), a sponsor (numbered like any other; leaving it out is the
 * model's job), an image wrapped in a link (no words, so no number), a `mailto:` and a link hidden
 * in a `display:none` preheader.
 *
 * The publication is invented, as is every address, slug and line of prose.
 */
import type { GmailMessage } from '../../comms/gmail-api';
import { encodeBody } from './encode';

const HTML = `<!doctype html>
<html lang="en" dir="ltr">
  <head><meta charset="utf-8"><title>Tidewater Links #41</title></head>
  <body class="email-body">
    <div class="preview" style="display:none;font-size:1px;">Five things worth your week
      <a href="https://substack.com/redirect/00000000-0000-4000-8000-00000000000f">hidden link</a></div>
    <table width="600" cellpadding="0" cellspacing="0" role="presentation">
      <tr><td style="padding:16px 24px;font-size:12px;color:#777;">
        <a href="https://substack.com/redirect/2/eyJlIjoiaHR0cHM6Ly90aWRld2F0ZXIuc3Vic3RhY2suY29tL3N1YnNjcmliZSJ9">Subscribe here</a>
      </td></tr>
      <tr><td style="padding:0 24px;">
        <h1><a href="https://substack.com/app-link/post?publication_id=99&amp;post_id=41">Tidewater Links #41</a></h1>
        <p style="color:#777;font-size:13px;">
          <a href="https://substack.com/@odalys">Odalys Ferran</a> &middot; 6 min read</p>
        <a href="https://open.substack.com/pub/tidewater/p/links-41?utm_source=email">READ IN APP</a>
        <p>Brought to you by
          <a href="https://substack.com/redirect/11111111-1111-4111-8111-111111111111">Ballast, the freight dashboard</a>.</p>
        <p>The one to read this week is
          <a href="https://substack.com/redirect/22222222-2222-4222-8222-222222222222">Rui Sato on why dredging schedules are a commons</a>,
          which rebuilds the whole argument for shared silt surveys from first principles.</p>
        <p>A shorter note:
          <a href="https://substack.com/redirect/33333333-3333-4333-8333-333333333333">the port authority&#8217;s quarterly numbers</a>
          show dwell time down 8%.</p>
        <p><a href="https://substack.com/redirect/44444444-4444-4444-8444-444444444444"><img
             src="https://substackcdn.com/image/fetch/tidewater-chart.png" alt="" width="552" /></a></p>
        <p>Worth an hour: <a href="https://substack.com/redirect/55555555-5555-4555-8555-555555555555">a long interview with a harbour pilot</a>
          about the judgement calls no sensor makes.</p>
        <p>Rui's essay again, for anyone who skipped it:
          <a href="https://substack.com/redirect/22222222-2222-4222-8222-222222222222">the dredging commons</a>.</p>
        <p>Questions to <a href="mailto:tidewater@example.com">the mailbag</a>.</p>
      </td></tr>
      <tr><td style="padding:24px;border-top:1px solid #e4e4e4;font-size:12px;color:#777;">
        <p><a href="https://substack.com/redirect/66666666-6666-4666-8666-666666666666">Unsubscribe</a></p>
      </td></tr>
    </table>
  </body>
</html>`;

export const ROUNDUP_MESSAGE: GmailMessage = {
  id: 'gmail-roundup-2',
  threadId: 'thread-roundup-2',
  labelIds: ['INBOX', 'CATEGORY_UPDATES'],
  internalDate: '1789010800000',
  payload: {
    mimeType: 'multipart/alternative',
    headers: [
      { name: 'From', value: 'Odalys Ferran from Tidewater <tidewater@substack.com>' },
      { name: 'To', value: 'reader@example.com' },
      { name: 'Subject', value: 'Tidewater Links #41' },
      { name: 'Date', value: 'Tue, 16 Sep 2026 14:06:40 +0000' },
      { name: 'Message-Id', value: '<links-41@mail.tidewater.substack.com>' },
      { name: 'List-Unsubscribe', value: '<https://tidewater.substack.com/action/disable_email>' },
    ],
    parts: [
      {
        mimeType: 'text/html',
        headers: [
          { name: 'Content-Type', value: 'text/html; charset="utf-8"' },
          { name: 'Content-Transfer-Encoding', value: 'quoted-printable' },
        ],
        body: { size: HTML.length, data: encodeBody(HTML) },
      },
    ],
  },
};
