# Further reading: send the articles a post links to into the Reader or Instapaper

A summarised post's overview now ends with a Further reading checklist: the linked sources the model
judged worth reading in full, each sendable to the Reader or to Instapaper. No real model or
Instapaper account is called here: stand-ins answer for both.

Spec: [ALF-289](../../specs/archive/ALF-289.html)

## Coverage

| Criterion | Shown by |
| --- | --- |
| "prompt states both inclusion tests and the exclusions, calls empty the common answer" | [What the model is sent](#what-the-model-is-sent) |
| "input carries [n] markers and a numbered links block ... A post without HTML gets “none”" | [What the model is sent](#what-the-model-is-sent) |
| "Candidates exclude non-http(s) links ... Repeats share a number, and the list is capped at 150" | [Which links are candidates](#which-links-are-candidates) |
| "only URLs from the numbered list, deduped, in link order, at most 10" | [What gets stored](#what-gets-stored) |
| "New summaries are stamped prompt v2, and no existing summary is re-run" | [A Worker tick](#a-worker-tick) |
| "Instapaper article’s HTML is stored under the HTML ceiling, and its Send still re-saves by URL only" | [A Worker tick](#a-worker-tick), [What the route sends and answers](#what-the-route-sends-and-answers) |
| "renders last in the overview only when it has items. A v1 post shows no section" | [When the section shows](#when-the-section-shows) |
| "items tick like Novel ideas. Select all ticks only unsent items, and the bar offers" both sends | [Picking and sending](#picking-and-sending) |
| "Reader saves each ticked URL into the “To Reader” folder ... Instapaper saves to Unread. Both mark only confirmed saves" | [What the route sends and answers](#what-the-route-sends-and-answers) |
| "Sent items show “In Reader” (green) or “In Instapaper” (muted) and can’t be ticked" | [Picking and sending](#picking-and-sending) |
| "A partial send marks what landed, keeps the rest ticked, and toasts “Sent k of n …”" | [Sends that fail](#sends-that-fail) |
| "A missing To Reader folder answers 409 with its sentence, and nothing is saved" | [Sends that fail](#sends-that-fail) |
| "Without Instapaper credentials, the section is a plain list of links" | [Without Instapaper](#without-instapaper) |
| "open link opens the URL in a new tab and is not nested inside the row’s checkbox button" | [The open link](#the-open-link) |
| "WikiPicks’ Storybook baselines don’t move, and check is green" | Not shown: the claim is that nothing differs, and a green check is the gates' own output; pinned by the Storybook image snapshots of `post-row.stories.tsx`, `WikiNothingTicked`, `WikiTwoTicked`, `WikiSending`, `WikiAllSent` and `WikiPickedAcrossSections` |
| Added · ticking a link never ticks a wiki bullet, and the reverse | [Picking and sending](#picking-and-sending) |
| Added · while a send is in flight every control is disabled and the pressed button reads "Sending…" | [A send in flight](#a-send-in-flight) |
| Added · after a send, lost focus moves to the next link still to tick | [Picking and sending](#picking-and-sending) |
| Added · a link in both sent lists reads "In Reader" | [Picking and sending](#picking-and-sending) |
| Added · a malformed list hides only this section | [When the section shows](#when-the-section-shows) |
| Added · each bookmark is titled with the model's title and described with its note | [What the route sends and answers](#what-the-route-sends-and-answers) |
| Added · nothing saved: Instapaper's status and sentence, ticks kept, nothing marked | [Sends that fail](#sends-that-fail) |
| Added · links already sent or no longer in the list: 200, row unchanged, Instapaper not called | [What the route sends and answers](#what-the-route-sends-and-answers) |
| Added · bad body 400, unknown post 404, unconfigured 501 | [What the route sends and answers](#what-the-route-sends-and-answers) |
| Added · no save starts after 20 s; the rest come back unsent | [What the route sends and answers](#what-the-route-sends-and-answers) |
| Added · saved but the marks can't be recorded: 500 that says the links were saved | [What the route sends and answers](#what-the-route-sends-and-answers) |
| Added · a re-summarise that keeps a link keeps its sent mark | [A Worker tick](#a-worker-tick) |
| Added · the database append is atomic per destination, deduped, and refuses an unknown destination | [The sent marks in the database](#the-sent-marks-in-the-database) |

## Shot list

### What the model is sent
`exec`: run `npm run eval:reader -w workers -- --fixtures` (billed path) with `ANTHROPIC_BASE_URL` pointed at a stand-in that records each request. Print the recorded essay system prompt's Further reading paragraph, the link-roundup user turn (`[n]` markers plus `--- links ---`) and the plain-text-only post's `none` block. Criteria: prompt wording; markers and links block.

### Which links are candidates
`exec`: `eval:reader -- --instapaper --dry-run` against a stand-in Instapaper (`INSTAPAPER_API_URL`, fake credentials) serving two crafted articles: one with mailto:, an image-only anchor, the canonical URL with a query, `/@` byline, app-link, `redirect/2/` and a repeated link; one with 160 links. Print the numbered list (the second trimmed to its first and last lines, ending at [150]). Criterion: candidate filter.

### What gets stored
`exec`: `eval:reader -- --instapaper --limit 1` (billed path) against the stand-in Instapaper serving a 14-link article (the roundup fixture has too few links to reach the cap) and the stand-in model answering with 14 picks out of order, including a duplicate number, a number not in the list and a blank title. Print the picks sent beside the script's `further reading` block. Criterion: stored URLs.

### A Worker tick
`exec`: a `.mjs` harness beside the doc bundles the scheduled tick against an in-memory database, stand-in Instapaper and stand-in model. Seed a v1 `done` post, a re-queued post with a sent mark, and two To Reader bookmarks (one HTML under the ceiling, one over). Print model calls and, per row, `prompt_version`, stored HTML length or null, and sent marks. Criteria: v2 stamp and no re-run; article HTML; marks survive re-summarise.

### The sent marks in the database
`exec`: a `.mjs` on a throwaway Postgres with all migrations applied, calling `append_further_reading_sent` with repeated URLs for each destination and then an unknown one. Print the two arrays and the error. Criterion: database append.

### Picking and sending
Screenshots from a throwaway Playwright spec on the mocked app with the wiki writable: (1) overview at rest, (2) one wiki bullet and two links ticked with separate bars, (3) Select all with one link already sent, (4) after Send to Reader by keyboard, showing the focus ring on the next link, (5) after Send to Instapaper, green and muted marks with a seeded both-lists link reading "In Reader". A GIF of the bar folding in at the first tick. Criteria: ticking and Select all; sent marks; separate selection; focus; both lists.

### A send in flight
GIF: the app booted with a preloaded fetch stub that delays `bookmarks/add` by 3 s; tick two, press Send to Reader, record "Sending…", disabled controls, then the marks. Criterion: in flight.

### Sends that fail
Live app stills. Partial: fetch stub fails only the second URL; shot shows one mark, the other still ticked and the "Sent 1 of 2" toast. Missing folder: seed `instapaperFolders: []`; toast with ticks kept. Nothing saved: seed `instapaperErrorCode`; toast with ticks kept. Criteria: partial send; 409 (screen half); nothing saved.

### What the route sends and answers
`exec`: a `.mjs` that boots the app on the Supabase mock with a session cookie and calls the routes, printing status, body and the mock's recorded Instapaper calls. Requests: Reader send (folder_id, title, description); Instapaper send (no folder); the post's own Send on an article row that has HTML (URL only, no content); 409 with no folder (only `folders/list` recorded); repeat and unoffered URL; bad body, unknown id, unconfigured (second boot); stubbed 11 s saves of three links (third unsent); stubbed append failure (500). Criteria: both send destinations and confirmed marks; article re-save; 409; the route Added rows.

### When the section shows
Live app screenshots of three expanded posts: with items (section last, after "Who should read it"), a v1 post (no section), and a post with a malformed `further_reading` (rest of the overview intact). Criteria: placement and absence; malformed list.

### Without Instapaper
Screenshot of the Storybook story `FurtherReadingNoInstapaper` (the E2E harness always configures Instapaper). Criterion: plain list.

### The open link
Still of a row with its ↗, plus `exec` of a throwaway browser script against the running app: click ↗ and print the new tab's URL, the row's `aria-checked`, and the count of links inside any checkbox (0). Criterion: open link.
