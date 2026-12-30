---
branch: claude/intelligent-sagan-o1a5h9
---

# ALF-387: a mobile design skill, a phone audit, and shared touch patterns

*2026-12-28T08:42:23.632Z*

ALF-387 had no spec (skip-refinement), so the rows below come from the ticket: write a mobile-design skill, audit every phone screen, audit the past mobile fixes, then refactor to fix what the audits found and leave reusable patterns behind. Captures are at 390x844 with a touch pointer unless a section says otherwise. In a before/after pair the left half is the pre-change app and the right half is this branch, on the same seeded state. The seed is deliberately hostile: long titles, one unbroken 60-character token, long URLs.

## Coverage

| Requirement | Shown by |
| --- | --- |
| A mobile-design best-practices skill | [The skill](#the-skill) |
| Audit all mobile screens | [The audits](#the-audits) |
| Audit the past manual mobile fixes | [The audits](#the-audits) |
| Pattern · 44px targets owned by the atoms (`touch:min-h-11`, `tap-target`) | [Tap targets](#tap-targets) |
| Pattern · `touch:` is the one condition for finger affordances | [Touch is not width](#touch-is-not-width) |
| Pattern · overlays fit the phone and the keyboard | [Overlays](#overlays) |
| Pattern · user text never widens the page | [Overflow](#overflow) |
| Pattern · nothing reachable only by hover | [Touch is not width](#touch-is-not-width), [Tasks](#tasks) |
| Pattern · outside-dismiss only on a completed tap | [Dismiss on a tap](#dismiss-on-a-tap) |
| Pattern · safe areas (`viewport-fit=cover`, inset padding) | [Safe areas](#safe-areas) |
| Fixes · Tasks | [Tasks](#tasks) |
| Fixes · Code | [Code](#code) |
| Fixes · Comms | [Comms](#comms) |
| Fixes · Reader and Wiki | [Reader and Wiki](#reader-and-wiki) |
| Fixes · Habits and shell | [Habits and shell](#habits-and-shell) |
| Added · a permanent phone-invariants e2e spec | [The invariants spec](#the-invariants-spec) |
| Moved Storybook baselines | [Moved baselines](#moved-baselines) |

## The skill

[`.claude/skills/mobile-design/SKILL.md`](../../../.claude/skills/mobile-design/SKILL.md) holds the house conventions: which atom owns which phone behaviour, the rules left to a call site, and how to test and audit. [`references/best-practices.md`](../../../.claude/skills/mobile-design/references/best-practices.md) holds the 35 general rules behind them with their sources (WCAG 2.2, Apple HIG, Material, web.dev, MDN), including where those sources disagree and which side this app takes.

## The audits

[`docs/audits/ALF-387-mobile/`](../../audits/ALF-387-mobile/README.md) has the reports: one per module from 75 captured phone states, one on the shared atoms, and [`history.md`](../../audits/ALF-387-mobile/history.md), which classifies every past mobile fix by root cause and lists where the same cause was still latent. Its conclusion drove the refactor: past fixes were made at call sites, so the fix here goes into the atoms.

## Tap targets

Text controls get a real 44px box on touch. Small icon controls and pills keep their size and grow only their hit area, through a `tap-target` utility that draws a centred 44px `::before`. The new `Atoms/TouchTargets` story renders the atoms at phone size:

![](mobile-design-image-1.png)

Today: the checkbox, the chevron and "Show completed" were 20 to 32px. Titles now wrap instead of truncating.

![](mobile-design-image-2.png)

The Code landing page: the PR-ratio legend and the "Needs human action" rows are 44px rows now.

![](mobile-design-image-3.png)

`CheckboxField` toggles from anywhere on its row. Here one tap on the hint text, not the 16px box, unchecks "Needs refinement":

![](mobile-design-image-4.png)

## Touch is not width

A phone in landscape is 844px wide, past the `md` breakpoint, so everything gated on width treated it as a desktop: row actions hidden until hover, 16px checkboxes. Those conditions now use `touch:` (narrow, or a coarse pointer). Landscape on this branch: the row menus and the description pencil show without a hover.

![](mobile-design-image-5.png)

The same switch reaches tablets. A story opened at 1024x768 with a touch pointer is the full-screen sheet with a pinned action bar; before, anything 768px or wider got the centred desktop card.

![](mobile-design-image-6.png)

## Overlays

`FormDialog` is a bottom sheet on a phone, placed on the visual viewport, with a close button when the content has none. Before, it was a centred card with no height cap.

![](mobile-design-image-7.png)

With the viewport cut to 440px, standing in for a raised keyboard, the sheet stays inside what is visible. It opens on the first field:

![](mobile-design-image-8.png)

and scrolls to its actions:

![](mobile-design-image-9.png)

The new-habit dialog, same atom:

![](mobile-design-image-10.png)

Menu rows are 44px.

![](mobile-design-image-11.png)

The due-date picker on the same task: 44px days and arrows in a wider grid.

![](mobile-design-image-12.png)

The navigation drawer is wider and its rows are 44px.

![](mobile-design-image-13.png)

With 28 folders the drawer's list scrolls to the last one and to "Completed" below it. Before, the list had no height to scroll in, so rows past the bottom edge could not be reached.

![](mobile-design-image-14.png)

## Overflow

The backlog: the audit's probe measured `<main>` 175px wider than the screen, which is why the before half ends mid-button at its right edge. A fixed 3x2 grid of reorder buttons starved the title. On touch the six buttons are now one Reorder button, and the unbroken token wraps.

![](mobile-design-image-15.png)

The Reorder button opens the six moves as a menu, with the ones that don't apply disabled:

![](mobile-design-image-16.png)

People: a long email handle pushed the card past the screen (93px by the probe).

![](mobile-design-image-17.png)

A wiki page with a long token: prose now wraps inside the screen.

![](mobile-design-image-18.png)

Further down the same page, the wide code line and the five-column table each scroll inside their own box instead of widening the page. The code block is shown scrolled 140px:

![](mobile-design-image-19.png)

## Dismiss on a tap

A rename editor is open (left). A real touch swipe that starts outside it, sent through CDP `Input.dispatchTouchEvent`, leaves it open (middle); before, the swipe's first `pointerdown` cancelled the edit. A tap outside still closes it (right).

![](mobile-design-image-20.png)

## Safe areas

Emulated Chromium reports every inset as 0, so these force an iPhone's insets (47px top, 34px bottom) with CDP `Emulation.setSafeAreaInsetsOverride`. The header, the drawer and the bottom sheet each pad themselves clear of the notch and the home indicator. The keyboard and the installed app still need a look on a real iPhone.

![](mobile-design-image-21.png)

## Tasks

A folder: the description's edit pencil is visible without hover, and the rows have room for a thumb. The pills stay dense; only their hit area grew.

![](mobile-design-image-22.png)

Priority: titles wrap to two lines instead of cutting off mid-word.

![](mobile-design-image-23.png)

The due chip in Today and Priority was a label; tapping it now opens the date picker.

![](mobile-design-image-24.png)

Select mode in the Inbox: the bulk bar is a 2x2 grid of full-size buttons, and the reason an action is disabled is written under it rather than left in a hover tooltip.

![](mobile-design-image-25.png)

A task's details: the chips are full-size buttons and the notes field grows with its text instead of scrolling inside three lines.

![](mobile-design-image-26.png)

## Code

The board: toolbar buttons, the epic's buttons and the card actions are 44px, with a gap between Refine and Skip.

![](mobile-design-image-27.png)

## Comms

The queue: a long sender name ellipsizes inside its row instead of being clipped by the card edge.

![](mobile-design-image-28.png)

Examples: the long sender wraps, and the purge controls are thumb-sized.

![](mobile-design-image-29.png)

## Reader and Wiki

Reader rows: 44px verbs with space between them.

![](mobile-design-image-30.png)

Publications: the feed field and its button, the search field and the per-publication controls.

![](mobile-design-image-31.png)

The wiki landing page. The web's dots stay small on purpose: the force layout puts them closer together than 44px, and the list below reaches every page.

![](mobile-design-image-32.png)

## Habits and shell

Habits: the ⋯ menu sits in the card header and the stats have room. The probe measured this page 270px wider than the screen before; the card's right edge is now inside it.

![](mobile-design-image-33.png)

## The invariants spec

`frontend/e2e/mobile-invariants.spec.ts` now walks every route at phone size on each push and fails on a sideways pan, anything past the right edge, a control under 44px, or an overlay off screen. Its `ALLOWED` list holds two exceptions, each with its reason. Writing it found three gaps the audit had missed (the header wordmark, the PR-ratio legend links, symbol-only priority badges), all fixed here.

## Moved baselines

Committed Storybook baselines that moved, plus 2 new ones (`atoms-touchtargets--phone`, `--phone-calendar`). All but one are phone-viewport stories. The exception is `reader-readinglistview--empty`: empty-state text is now full contrast on every screen size. Each image is baseline, changed pixels, new render.

`atoms-gallery--mobile-library`

![](mobile-design-image-34.png)

`code-backlog--mobile-rows`

![](mobile-design-image-35.png)

`code-board--mobile-board`

![](mobile-design-image-36.png)

`code-storydetailmodal--mobile-block-reason`

![](mobile-design-image-37.png)

`code-storydetailmodal--mobile-blocked`

![](mobile-design-image-38.png)

`code-storydetailmodal--mobile-editing-long-notes`

![](mobile-design-image-39.png)

`code-storydetailmodal--mobile-keyboard-up`

![](mobile-design-image-40.png)

`code-storydetailmodal--mobile-more-actions-open`

![](mobile-design-image-41.png)

`code-storydetailmodal--mobile-needs-refinement`

![](mobile-design-image-42.png)

`code-storydetailmodal--mobile-priority-menu-open`

![](mobile-design-image-43.png)

`code-storydetailmodal--mobile-ready-for-dev`

![](mobile-design-image-44.png)

`code-storydetailmodal--mobile-with-sessions`

![](mobile-design-image-45.png)

`habits-historygrid--touch-grid`

![](mobile-design-image-46.png)

`habits-historygrid--touch-sheet-logging`

![](mobile-design-image-47.png)

`habits-historygrid--touch-sheet-skipped`

![](mobile-design-image-48.png)

`reader-docsview--phone-list`

![](mobile-design-image-49.png)

`reader-docsview--phone-viewer`

![](mobile-design-image-50.png)

`reader-readinglistview--empty`

![](mobile-design-image-51.png)

`shell-mobilesearch--open-with-results`

![](mobile-design-image-52.png)

`shell-mobilesearch--show-completed`

![](mobile-design-image-53.png)

`tasks-cascademodal--mobile-modal`

![](mobile-design-image-54.png)

`tasks-inboxscreen--mobile-inbox`

![](mobile-design-image-55.png)

`tasks-taskrow--mobile-cards`

![](mobile-design-image-56.png)

`tasks-taskrow--mobile-column-collapse`

![](mobile-design-image-57.png)

`tasks-taskrow--mobile-notes-truncate`

![](mobile-design-image-58.png)

`wiki-wikiview--landing-phone`

![](mobile-design-image-59.png)
