/**
 * A link roundup in the live Substack template: the post IS its links.
 *
 * What the further-reading link numbering has to get right is all in here, in the order real mail
 * puts it. The chrome comes first — a `substack.com/redirect/2/<base64>` subscribe wrapper, the
 * image-only hero (an anchor with no visible text), the `app-link` title and the `@author` byline —
 * then the post's own `open.substack.com/pub/…/p/…` address. The body's links are opaque
 * `substack.com/redirect/<uuid>` wrappers, one of them linked twice (from the intro and again from
 * its item), with a sponsor block between the items and a `mailto:` tip line. The footer repeats
 * the chrome: a `redirect/2/` "read next" and two `redirect/<uuid>` subscription links, which no
 * mechanical rule can tell from body links — judging those is the model's job.
 *
 * The publication is invented, as is every address, slug and line of prose: nothing personal
 * appears in any fixture.
 */
import type { GmailMessage } from '../../comms/gmail-api';
import { encodeBody } from './encode';

/** `display:none`, as the template spells it on the preheader. */
const HIDDEN = 'display:none;font-size:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;';

const HTML = `<!doctype html>
<html lang="en" dir="ltr">
  <head><meta charset="utf-8"><title>Tidewater Weekly &#8212; Links for the week</title></head>
  <body class="email-body">
    <div class="preview" style="${HIDDEN}">Four things worth your time on ports, plus one I disagree with</div>
    <table width="600" cellpadding="0" cellspacing="0" role="presentation">
      <tr><td style="padding:16px 24px;font-size:12px;color:#777;">
        <a href="https://substack.com/redirect/2/eyJlIjoiaHR0cHM6Ly90aWRld2F0ZXIuc3Vic3RhY2suY29tL3N1YnNjcmliZSJ9">Subscribe here</a>
      </td></tr>
      <tr><td style="padding:0 24px;">
        <a href="https://substack.com/redirect/2/eyJlIjoiaHR0cHM6Ly90aWRld2F0ZXIuc3Vic3RhY2suY29tL3AvbGlua3MtZm9yLXRoZS13ZWVrIn0"><img
             src="https://substackcdn.com/image/fetch/tidewater-hero.png" alt="" width="552" /></a>
        <h1><a href="https://substack.com/app-link/post?publication_id=3381&amp;post_id=99102">Links for the week</a></h1>
        <p><a href="https://substack.com/@orrinbale">Orrin Bale</a> &middot; 6 min read</p>
        <a href="https://open.substack.com/pub/tidewater/p/links-for-the-week?utm_source=email&amp;utm_campaign=email-read-in-app">READ IN APP</a>
        <p>A quieter week, so fewer links than usual. The one to read in full is the
          <a href="https://substack.com/redirect/3c1f7a20-5b6e-4d0a-9e41-2a7c6b9d8e10">berth-scheduling paper</a>;
          everything else is optional.</p>
        <h3>1. The berth-scheduling paper</h3>
        <p><a href="https://substack.com/redirect/3c1f7a20-5b6e-4d0a-9e41-2a7c6b9d8e10">Queueing without a
          harbour master</a> runs eighteen months of open telemetry through a scheduling model and
          finds the waiting-time tail vanishes once every operator sees the same feed.</p>
        <h3>2. A reply worth having</h3>
        <p>The best case against it so far:
          <a href="https://substack.com/redirect/7d2e9b41-0c3a-4f58-b6e7-5a1d2c3e4f60">Open data, closed
          margins</a>, which argues the gains went to shippers and the operators paid for them.</p>
        <div style="background:#f4f4f4;padding:12px;">
          <p><strong>Sponsored</strong> &mdash; Ship smarter with
            <a href="https://substack.com/redirect/a90b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d">PortPilot&trade;,
            the routing suite for modern fleets</a>.</p>
        </div>
        <h3>3. Quick hits</h3>
        <p>The <a href="https://substack.com/redirect/5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9">port authority's
          2026 tonnage table</a> (one number: up 11%), and a
          <a href="https://substack.com/redirect/b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e">glossary of berth
          terms</a> if you need one.</p>
        <p>Tips to <a href="mailto:tips@tidewater.example">tips@tidewater.example</a>.</p>
      </td></tr>
      <tr><td style="padding:24px;border-top:1px solid #e4e4e4;font-size:12px;color:#777;">
        <p><strong>Read next</strong> &mdash;
          <a href="https://substack.com/redirect/2/eyJlIjoiaHR0cHM6Ly90aWRld2F0ZXIuc3Vic3RhY2suY29tL3AvbGFzdC13ZWVrIn0">Last week's links</a></p>
        <p>You are receiving this because you subscribed to Tidewater Weekly.
          <a href="https://substack.com/redirect/0f9e8d7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f">Manage your subscription</a> or
          <a href="https://substack.com/redirect/e4d3c2b1-a0f9-4e8d-8c7b-6a5f4e3d2c1b">unsubscribe</a>.</p>
      </td></tr>
    </table>
  </body>
</html>`;

/** A roundup whose body links are all `redirect/<uuid>` wrappers, one of them linked twice. */
export const ROUNDUP_MESSAGE: GmailMessage = {
  id: 'gmail-roundup-1',
  threadId: 'thread-roundup-1',
  labelIds: ['INBOX', 'UNREAD', 'CATEGORY_UPDATES'],
  internalDate: '1789100000000',
  payload: {
    mimeType: 'multipart/alternative',
    headers: [
      { name: 'Mime-Version', value: '1.0' },
      { name: 'Subject', value: 'Links for the week' },
      { name: 'From', value: 'Orrin Bale from Tidewater Weekly <tidewater@substack.com>' },
      { name: 'To', value: 'reader@example.com' },
      { name: 'Message-Id', value: '<roundup-1@mail.tidewater.substack.com>' },
      { name: 'List-Id', value: 'Tidewater Weekly <tidewater.substack.com>' },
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
