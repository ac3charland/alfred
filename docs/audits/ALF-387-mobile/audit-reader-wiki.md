# ALF-387 audit: reader + wiki on 390x844 touch

Paths are under `frontend`. Shots are under `shots`. All 12 states' screenshots and probes were reviewed.

## Verdict
- Fine: the drawers fit and close on the backdrop (only their row heights are short, W/R-9). Document-level horizontal overflow is 0 everywhere. The wiki landing, concept-of-the-day card (whole card is the hit area) and empty states read well. The kind menu fits within 390px (flush to the right edge).
- Not reported: the probe's "14px input" readings. The built CSS applies the coarse-pointer 16px rule (verified by loading `.next` CSS in a touch context: input and textarea compute to 16px), so those are a capture artifact.
- Not captured: wiki section lists, search results, doc viewer, action items, further reading, and publication candidates (none seeded). Findings on those are from code and marked so.

## High

### H1. Wiki page pans sideways (204px / 300px)
`wiki/02-page.json` mainOverflowPx 204, `wiki/03-page-long.json` 300 (main scrollWidth 594 / 690). `wiki/02-page-fold.png`: the backlink summary runs off the right edge. `03-page-long-fold.png`: the page summary is cut at "configuration_ov".
Cause: no wrap rule outside the markdown body. `wiki-page-view.tsx:167` (summary `<p>`), `wiki.styles.ts:28-36` (row title and summary).
Fix: add `[overflow-wrap:anywhere]` to the root div in `wiki-view.tsx:60` (inherited, so it covers header, rows, search results and section views). The body already has it.

### H2. Reader rows clip long unbroken text with no ellipsis
`reader/01-posts.json` clippedText: row wrapper scrollWidth 695 vs client 358. Same in `05-archive.json` (695) and `06-docs.json` (591). `06-docs-fold.png`: the gist ends "configuration_overr". `01-posts.png`: the title ends at "..._configuration" and the rest of the token is gone.
Cause: `post-row.styles.ts:22` `rowCollapseInnerClass = 'min-w-0'` sits inside `overflow-hidden` (`post-row.tsx:425`, `doc-row.tsx:173`).
Fix: `'min-w-0 [overflow-wrap:anywhere]'`. One line fixes reading list, archive and docs.

## Medium

### M1. Every row verb and control is 16-32px tall, 6px apart
`01-posts.json`: Send 137x32, Overview 78x32, Archive 67x32, Add to Inbox 115x32, Retry 133x32, Original 86x32, Sort 142x32. Row and line gaps are 6px (`post-row.styles.ts:132` `gap-1.5`); Send (which archives the post) sits 6px from Archive/Overview. Overview panel: Select all 79x32, Re-summarise 132x32. Capture: input and Add 32px. Docs: same verbs at 32, Unread/Read 26.
Fix (shared, affects all modules and Storybook baselines):
- `atoms/button.tsx` base sizes: `touch:min-h-11`. Use min-h, not h, because `reader-checklist.styles.ts:35` sets `h-auto` on multi-line tick rows.
- `atoms/input.tsx`, `atoms/text-field.tsx`: `touch:min-h-11` (`captureInputClass` `h-8` then grows too).
- `atoms/toggle-button.tsx`: `touch:min-h-11 touch:px-3`.
- `post-row.styles.ts:132`: `gap-2 touch:gap-x-2 touch:gap-y-2`. To keep one line for three verbs at 390px, keep `verbButtonClass` padding.
- `atoms/dropdown-menu.tsx` items: `touch:min-h-11` (Sort menu, "Add as").

### M2. Publications card controls are 20-26px
`04-publications.json`: name (edit) 98x20 / 324x20, kind chip 91x22, Enabled/Paused 70x26, Add a note 324x20 (`04-publications-fold.png`). A thumb aiming at a neighbour toggles a subscription or opens the keyboard.
Fix: `atoms/badge.tsx` `asButton` form gets `touch:min-h-11 touch:px-3`; ToggleButton per M1; `atoms/inline-edit-trigger.tsx` and the trigger in `atoms/editable-text-field.tsx:80` get `touch:min-h-11`.

### M3. Wiki web: unnamed 24px dots that navigate on first tap
`wiki/01-landing-fold.png`: 53 dots, 3 named. `01-landing.json`: 24x24 links, centres as close as 25px; visible dots about 8-14px. Touch has no hover, so a tap opens a page you could not identify.
Fix: in `web/use-wiki-web-gestures.ts` / `web/wiki-web.tsx`, on coarse pointer the first tap lights and names the node (`stage.light`) and a second tap (or a named 44px "Open <title>" chip under the stage) navigates. Enlarging the hit areas alone would overlap.
Also: the Fit button (`wiki-web.tsx:236`) is IconButton `md` = 24x24. Give `atoms/icon-button.tsx` `touch:min-h-11 touch:min-w-11` (check dense rows) or set it on `fitButtonClass`.

### M4. Long-page tables split words mid-letter instead of scrolling
`03-page-long.png`: headers read "Colum / n two". `wiki-markdown.styles.ts:21` `[overflow-wrap:anywhere]` shrinks cells' min-content, so the `[&_table]:overflow-x-auto` at :42 never engages.
Fix: add `[&_table]:[overflow-wrap:normal]` (long URL cells then scroll inside the table).

### M5. Reader header spends over half the first screen on status, with a duplicate
`01-posts-fold.png`: the first post starts at y≈471 of 844. "Gmail (personal) has never synced" appears in the banner and again in the amber note. (Seeded degraded state.)
Fix: `reader-header.tsx:254-263` / `reading-list-view.tsx`: skip the gmail note when `banner.kind === 'gmail'`; same for stalled/summariser.

### M6. Publication candidate row can push "Add as" off screen (code only)
`publications-candidates.tsx:84-92`: the text column has no `min-w-0` or wrap rule, and the button is `whitespace-nowrap`. Sender handles in this data are 100+ characters.
Fix: text column `min-w-0 [overflow-wrap:anywhere]`, button wrapper `shrink-0`.

## Low

- L1. Wiki "← Concepts" back link is a 20px target (`02-page.json`). `wiki.styles.ts:48` `backLinkClass`: `touch:py-3`. Page rows without a summary are about 36px: `pageRowClass` `touch:min-h-11` (code).
- L2. Docs ticket eyebrow link is 53x16, just above the 31px title button (`06-docs.json`); a miss goes to the Code board. `doc-row.tsx:72` `touch:-my-3 touch:py-3`; title ClickableCard `touch:min-h-11`.
- L3. Drawer: nav rows 36-38px and module switcher 34.6x28 (`08-drawer.json`, `wiki/04-drawer.json`). `lib/ui/nav-link-class.ts`: `touch:min-h-11`; switcher belongs to the shell.
- L4. Row text is inset to x=29 while headings and banner sit at x=16, leaving a 332px column (`01-posts.png`, `05-archive.png`). `post-list.tsx:31` and `docs-view.tsx` groups: `-mx-3`, as wiki "Linked from" does (`wiki-page-view.tsx:127`).
- L5. A long overview can only be closed by scrolling back up (`02-post-overview-open.png`). Add a "Hide overview" verb to the footer (`post-row.tsx:618`) on touch.
- L6. Wiki page repeats the 40px "Wiki · 58 pages" heading above every article; the title starts at y≈220 (`02-page-fold.png`). Hide `WikiHeader` on the page route on phones (`wiki-view.tsx:61`), keeping the sync-failure line.
- L7. Note pencil is hover-only (`atoms/inline-note-field.tsx:94`): add `touch:opacity-100`.
- L8. Kind menu descriptions are 11px (`07-publication-kind-menu.json`) and the panel touches the right edge (x≈389). `publications-card.tsx:35` and `publications-candidates.tsx:113`: `text-xs`; `atoms/popover.tsx`: `collisionPadding={8}`.
- L9. Keyboard hints: `add-feed-form.tsx` input `enterKeyHint="go"`; `inbox-capture.tsx:86` `enterKeyHint="send"`; search inputs `enterKeyHint="search"`.
- L10. Doc viewer markdown (code only): `components/code/spec-view.tsx` prose branch has no wrap rule or table handling; add `[overflow-wrap:anywhere] [&_table]:block [&_table]:overflow-x-auto [&_table]:[overflow-wrap:normal]`.
