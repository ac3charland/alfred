---
branch: claude/serene-archimedes-0hrefx
---

# Reader module: the pipe and the reading list

*2026-09-18T12:51:47.240Z*

ALF-233 builds the Reader's pipe end to end and gives the owner a reading list: the schema, the module shell, intake and extraction from the comms mirror, the Sonnet 5 summariser, the list with its two verbs, and the one Comms change the epic sanctions.

The summariser itself needs a key and a real mailbox, so it belongs to the checkpoint (spec §12). Everything below runs with no key, no bill and no network: the extractor against committed fixtures, and the UI driven through the in-memory Supabase mock the E2E harness boots.

## 1 · Extraction, from real newsletter mail

The eval script replays six committed Gmail `messages.get` fixtures through the same extractor the tick uses. Their SHAPE is taken from the owner's own Substack mail — the anchor order, the two hidden preheaders, the RFC 2047 subjects, the MIME layout — and every word inside that shape is invented. Each block is what the pipe would write to `reader_posts`: title from the Subject (decoded — the first one arrives as two adjacent encoded words split mid-word, carrying a curly apostrophe and an emoji), author from the From display name, the canonical URL by B8's rule (the first `/p/<slug>` link on any host, with an optional `/pub/<name>` in front of it, else an anchor whose text offers the web version, else the mailbox fallback), the word count off the stored text — with the preheaders' invisible padding already dropped — and whether HTML was found at all. Each block also lists the links the summariser may pick Further reading from, numbered as its prompt numbers them (added later, with a sixth fixture, a link roundup).

```bash
npm run eval:reader -w workers -- --fixtures --dry-run 2>/dev/null
```

```output

> workers@0.0.0 eval:reader
> node --import ./scripts/ts-resolve.mjs scripts/reader-eval.ts --fixtures --dry-run

reader eval — 6 fixtures, extraction only

essay
  publication    Mira Vantz from Harborline
  title          Harborline’s Grain Ledger 🤝 the berth telemetry
  author         Mira Vantz from Harborline
  canonical URL  https://open.substack.com/pub/harborline/p/the-grain-ledger
  word count     268
  html_extracted true
  links          4
    [1] https://substack.com/redirect/8f2c0b7e-4d19-4a2b-9c51-6f0ab2e77d41
    [2] https://substack.com/redirect/1b6d40aa-2f77-4c0e-8f13-9a5e2c1d3b88
    [3] https://substack.com/redirect/6c3e19d5-70b8-4a51-bb2f-52f0c8e9a4d7
    [4] https://substack.com/redirect/9a7f22c1-05de-4b39-8c64-1d33ba70e5f2

read-in-app
  publication    The Cadence Weekly
  title          Ten links, one argument
  author         The Cadence Weekly
  canonical URL  https://cadence.substack.com/i/149023188/9f2a?utm_source=email
  word count     95
  html_extracted true
  links          5
    [1] https://lateralnotes.example.com/2026/09/the-queue-is-the-product
    [2] https://portstudies.example.org/2026/09/berth-occupancy
    [3] https://slackwater.example.net/essays/against-the-sprint
    [4] https://cadence.substack.com/subscribe
    [5] https://cadence.substack.com/action/disable_email

plain-text-only
  publication    tallowfield
  title          Notes from the third week
  author         tallowfield
  canonical URL  none → mailbox
  word count     190
  html_extracted false
  links          none

platform-mail
  publication    Substack
  title          Your weekly Substack digest
  author         Substack
  canonical URL  none → mailbox
  word count     33
  html_extracted true
  links          3
    [1] https://substack.com/redirect/harborline-latest
    [2] https://substack.com/redirect/slackwater-latest
    [3] https://substack.com/notifications

reaction-notification
  publication    Pell Marrow
  title          Pell Marrow liked Berth 9 at midnight
  author         Pell Marrow
  canonical URL  https://tidewrack.substack.com/p/berth-9-at-midnight
  word count     19
  html_extracted true
  links          2
    [1] https://open.substack.com/users/900012-pell-marrow
    [2] https://tidewrack.substack.com/api/v1/post/900456/unsubscribe

roundup
  publication    Orrin Bale from Tidewater Weekly
  title          Links for the week
  author         Orrin Bale from Tidewater Weekly
  canonical URL  https://open.substack.com/pub/tidewater/p/links-for-the-week
  word count     169
  html_extracted true
  links          7
    [1] https://substack.com/redirect/3c1f7a20-5b6e-4d0a-9e41-2a7c6b9d8e10
    [2] https://substack.com/redirect/7d2e9b41-0c3a-4f58-b6e7-5a1d2c3e4f60
    [3] https://substack.com/redirect/a90b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d
    [4] https://substack.com/redirect/5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9
    [5] https://substack.com/redirect/b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e
    [6] https://substack.com/redirect/0f9e8d7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f
    [7] https://substack.com/redirect/e4d3c2b1-a0f9-4e8d-8c7b-6a5f4e3d2c1b
```

The first fixture is the template Substack ships today: the post's own address appears only as `open.substack.com/pub/<name>/p/<slug>`, sitting behind two `substack.com/redirect/2/<base64>` wrappers that are never unwrapped — the second wrapper does carry the post's URL in its payload, but it expires. `publication` and `author` read alike here only because the eval has no roster: it takes the publication from the `From` display name, so there is no roster name for the `<Author> from <Publication>` strip to match against; the tick, which does hold the roster row, stores `Mira Vantz`.

The second fixture carries no post path of any shape, so it is reached through its button's text instead. The third is plain-text-only mail — no HTML part, so `html_extracted` is false and there is no anchor to take a canonical URL from; it falls back to the mailbox permalink. The last is a like notification — the one Substack mail that still carries a bare `/p/<slug>`, pointing at a post it is not about, which is why its sender must never reach the roster.

## 2 · The reading list, populated

The live app at `/reader`, seeded with `readerFixtureSet()` — one post per row state the story renders. Reading down: a done post with no link at all (`Open` disabled), `summary refused`, `summary failed`, `summarising…`, and two done posts with their gists. The heading carries "6 to read" and the nav badge the same 6; the switcher has grown its fourth segment.

![](reader-pipe-and-list-image-1.png)

## 3 · The overview

`Overview` expands the row in place into the model's four sections. Before — the row at rest, gist only:

![](reader-pipe-and-list-image-2.png)

After the click: the row takes the green border and the secondary wash, the verb becomes `Hide overview`, and Novel ideas / Evidence / The argument / Who should read it stack underneath.

![](reader-pipe-and-list-image-3.png)

## 4 · Archive

Archiving is an animation — the row fades and collapses before the mutation commits, so the list never jumps — which a still cannot show. Recorded live: three posts, `Archive` on the middle one, and the count falling from 3 to 2 as the row leaves.

![archiving a row: fade, collapse, and the count falls from 3 to 2](reader-pipe-and-list-video-4.gif)

## 5 · Open — canonical URL, or the mailbox fallback

`Open` is a real anchor, never a handler, so the owner can middle-click it. Where it points is B8's rule and D12's fallback. Both hrefs below were read straight off the rendered rows in the live list:

```bash
cat docs/demos/reader-pipe-and-list/open-hrefs.txt
```

```output
The Open verb, as it renders in the live list — read off each row’s anchor.

How near is the intelligence explosion, really?   (canonical_url set)
  href = https://secondthoughts.substack.com/p/how-near-is-the-intelligence-explosion

Import AI 412: three new evals, and a robot that folds   (canonical_url null,
  rfc822_message_id <import-ai-412@mail.substack.com>) -> the Gmail permalink
  href = https://mail.google.com/mail/u/0/#search/rfc822msgid:import-ai-412%40mail.substack.com
```

The mailbox row has no canonical URL, so the href is the Gmail `rfc822msgid:` search over its Message-ID with the angle brackets stripped and the value URL-encoded. The sixth fixture post has neither, and its `Open` renders disabled with a title saying why rather than disappearing — visible in the first screenshot.

## 6 · The phone, 390 × 844

Nothing in this story is desktop-only. The same rows, the same verbs, reached by touch — the verb row wraps and the gist reflows:

![](reader-pipe-and-list-image-5.png)

And one row expanded, all four overview sections stacked in the desktop order:

![](reader-pipe-and-list-image-6.png)

## 7 · The empty state

With nothing to read the heading says so rather than counting zero, and the shared `EmptyState` atom carries the resting message:

![](reader-pipe-and-list-image-7.png)

## 8 · The Comms shelf gives the Reader away

The one Comms surface this story changes (D14). Six inbound messages are seeded: one ASAP, one Today, one ordinary FYI receipt, and three newsletters the Reader has claimed. The shelf counts `1 message` — the claimed three are gone from it — and says where they went, with a live link to `/reader`.

![](reader-pipe-and-list-image-8.png)

## 9 · The shell: a fourth module

The sidebar widens to 256 px and the switcher's type drops to 13 px (B16) so four labels fit with none truncated. Reader is the active segment, in the module green, over its own three-link nav with the count badge on the reading list:

![](reader-pipe-and-list-image-9.png)

The same chrome inside the phone's hamburger drawer — the module is reached by touch exactly as the other three are:

![](reader-pipe-and-list-image-10.png)

### The moved ViewSwitcher baselines

Re-framing the switcher moves three committed visual snapshots, so the evidence is the snapshot gate's own diff images — reference on the left, the new render on the right, the changed pixels in the middle. Each shows the same thing: the three existing segments squeezing left to make room for Reader at the smaller type. The new baselines on this branch are that regenerated output, approved with `npm run test:storybook:update -w frontend` and committed verbatim — none was hand-edited.

![](reader-pipe-and-list-image-11.png)

![](reader-pipe-and-list-image-12.png)

![](reader-pipe-and-list-image-13.png)

The gate is green against the re-approved baselines: 182 snapshots pass, including the eight new reader ones and the fourth switcher story.
