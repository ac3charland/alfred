---
branch: claude/intelligent-sagan-o1a5h9
---

# ALF-387: a mobile design skill, a phone audit, and shared touch patterns

*2026-12-28T07:11:47.105Z*

ALF-387 had no spec (skip-refinement), so the rows below come from the ticket: write a mobile-design skill, audit every phone screen, audit the past mobile fixes, then refactor to fix what the audits found and leave reusable patterns behind. Every pair is the same seeded state at 390x844 with a touch pointer, before on the left and after on the right. The seed is deliberately hostile: long titles, one unbroken 60-character token, long URLs.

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
| Pattern · outside-dismiss only on a completed tap | Not shown: it differs only mid-gesture, when a swipe starts outside an open editor, and the e2e touch emulation has no native scroll gesture to record. Pinned by `lib/hooks/use-outside-press.test.tsx` |
| Pattern · safe areas (`viewport-fit=cover`, inset padding) | Not shown: emulated Chromium reports every inset as 0, so no capture differs. Pinned by `app/layout.test.ts` and `components/shell/app-shell.styles.test.ts`; needs a look on a real iPhone |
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

![](mobile-design-image-48.png)

Today: the checkbox, the chevron and "Show completed" were 20 to 32px. Titles now wrap instead of truncating.

![](mobile-design-image-1.png)

The Code landing page: the chart legend, the PR rows and the "Needs human action" rows are all 44px rows now.

![](mobile-design-image-2.png)

## Touch is not width

A phone in landscape is 844px wide, past the `md` breakpoint, so everything gated on width treated it as a desktop: row actions hidden until hover, 16px checkboxes. Those conditions now use `touch:` (narrow, or a coarse pointer). Landscape after the change: the row menus and the description pencil show without a hover.

![](mobile-design-image-3.png)

## Overlays

`FormDialog` is a bottom sheet on a phone, placed on the visual viewport, with a close button when the content has none. Before, it was a centred card with no height cap.

![](mobile-design-image-4.png)

With the viewport cut to 440px, standing in for a raised keyboard, the sheet stays inside what is visible and scrolls to its actions. Before, the card ran off both ends with body scroll locked.

![](mobile-design-image-5.png)

The new-habit dialog, same atom:

![](mobile-design-image-6.png)

Menu rows are 44px, and a menu is capped to the room beside its trigger and scrolls inside.

![](mobile-design-image-7.png)

The due-date picker: 44px days and arrows, and the popover no longer hangs off the left edge.

![](mobile-design-image-8.png)

The navigation drawer is wider, its rows are 44px, and its list scrolls; before, folders past the bottom edge could not be reached.

![](mobile-design-image-9.png)

## Overflow

The backlog panned 175px sideways: a fixed 3x2 grid of reorder buttons starved the title. The six buttons are now one Reorder menu on touch, and the unbroken token wraps.

![](mobile-design-image-10.png)

People panned 93px: a long email handle pushed the card past the screen.

![](mobile-design-image-11.png)

A wiki page with a long token and a wide code block panned 300px. Prose now wraps and the code block scrolls inside itself.

![](mobile-design-image-12.png)

## Tasks

A folder: the description's edit pencil is visible without hover, and the rows have room for a thumb. The pills stay dense; only their hit area grew.

![](mobile-design-image-13.png)

Priority: titles wrap to two lines instead of cutting off mid-word, and the due chip now opens the date picker here and in Today.

![](mobile-design-image-14.png)

## Code

The board: toolbar buttons, the epic's buttons and the card actions are 44px, with a gap between Refine and Skip.

![](mobile-design-image-15.png)

## Comms

The queue: a long sender name ellipsizes inside its row instead of being clipped by the card edge.

![](mobile-design-image-16.png)

Examples: the long sender wraps, and the purge controls are thumb-sized.

![](mobile-design-image-17.png)

## Reader and Wiki

Reader rows: 44px verbs with space between them.

![](mobile-design-image-18.png)

Publications: the feed field and its button, the search field and the per-publication controls.

![](mobile-design-image-19.png)

The wiki landing page. The web's dots stay small on purpose: the force layout puts them closer together than 44px, and the list below reaches every page.

![](mobile-design-image-20.png)

## Habits and shell

Habits: the card no longer pans 270px, the ⋯ menu sits in the header, and the stats have room.

![](mobile-design-image-21.png)

## The invariants spec

`frontend/e2e/mobile-invariants.spec.ts` now walks every route at phone size on each push and fails on a sideways pan, anything past the right edge, a control under 44px, or an overlay off screen. Its `ALLOWED` list holds two exceptions, each with its reason. Writing it found three gaps the audit had missed (the header wordmark, the PR-ratio legend links, symbol-only priority badges), all fixed here.

## Moved baselines

26 committed Storybook baselines moved and 2 are new (`atoms-touchtargets--phone`, `--phone-calendar`). All but one are phone-viewport stories. The exception is `reader-readinglistview--empty`: empty-state text is now full contrast on every screen size. Each image is baseline, changed pixels, new render.

`atoms-gallery--mobile-library`

![](mobile-design-image-22.png)

`code-backlog--mobile-rows`

![](mobile-design-image-23.png)

`code-board--mobile-board`

![](mobile-design-image-24.png)

`code-storydetailmodal--mobile-block-reason`

![](mobile-design-image-25.png)

`code-storydetailmodal--mobile-blocked`

![](mobile-design-image-26.png)

`code-storydetailmodal--mobile-editing-long-notes`

![](mobile-design-image-27.png)

`code-storydetailmodal--mobile-keyboard-up`

![](mobile-design-image-28.png)

`code-storydetailmodal--mobile-more-actions-open`

![](mobile-design-image-29.png)

`code-storydetailmodal--mobile-needs-refinement`

![](mobile-design-image-30.png)

`code-storydetailmodal--mobile-priority-menu-open`

![](mobile-design-image-31.png)

`code-storydetailmodal--mobile-ready-for-dev`

![](mobile-design-image-32.png)

`code-storydetailmodal--mobile-with-sessions`

![](mobile-design-image-33.png)

`habits-historygrid--touch-grid`

![](mobile-design-image-34.png)

`habits-historygrid--touch-sheet-logging`

![](mobile-design-image-35.png)

`habits-historygrid--touch-sheet-skipped`

![](mobile-design-image-36.png)

`reader-docsview--phone-list`

![](mobile-design-image-37.png)

`reader-docsview--phone-viewer`

![](mobile-design-image-38.png)

`reader-readinglistview--empty`

![](mobile-design-image-39.png)

`shell-mobilesearch--open-with-results`

![](mobile-design-image-40.png)

`shell-mobilesearch--show-completed`

![](mobile-design-image-41.png)

`tasks-cascademodal--mobile-modal`

![](mobile-design-image-42.png)

`tasks-inboxscreen--mobile-inbox`

![](mobile-design-image-43.png)

`tasks-taskrow--mobile-cards`

![](mobile-design-image-44.png)

`tasks-taskrow--mobile-column-collapse`

![](mobile-design-image-45.png)

`tasks-taskrow--mobile-notes-truncate`

![](mobile-design-image-46.png)

`wiki-wikiview--landing-phone`

![](mobile-design-image-47.png)
