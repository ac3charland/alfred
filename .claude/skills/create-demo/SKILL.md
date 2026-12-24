---
name: create-demo
description: >
  Describes the workflow for creating a demo doc: turning a spec's acceptance criteria (or the
  agreed plan, or a bug report) into captured evidence that a finished change works, before the PR
  opens. Covers the coverage table, choosing evidence, and capturing screenshots, GIFs and API
  output. Read whenever a behavioral change works and needs proving. Trigger on: "create a demo",
  "demo doc", "demonstrate the change", "prove it works", "screenshot the UI for the PR", "record a
  GIF", "before/after screenshots", "coverage table". For the `npm run demo` CLI itself, use the
  showboat skill.
---

# Creating a demo

Tests prove a change doesn't regress. A **demo doc** proves the new behavior happens, to a reviewer
who sees only what you captured. Create it once the change works and `check` is green, before you
open the PR. The `showboat` skill covers the CLI that writes the doc.

## Contents

**This file**

- [The workflow](#the-workflow)
- [The coverage table](#the-coverage-table)
- [Choosing evidence](#choosing-evidence)

**references/** — open the one that matches the evidence you chose

- [ui-screenshots.md](./references/ui-screenshots.md) — stills of a component in Storybook or of the
  live app, plus timezone, clock, phone and before/after shots
- [animations.md](./references/animations.md) — recording a GIF
- [headless.md](./references/headless.md) — API routes, database queries, Workers and scripts

## The workflow

1. **List the criteria.** Take them from whatever the work was built from:

   | Built from | Criteria |
   | --- | --- |
   | a refined story | every item in the spec's `#ac`, *Review focus* included |
   | skip-refinement | each requirement in the plan you settled with the human |
   | a bug | the reported symptom, plus each other place the same cause reached that this fix repairs |
   | an epic | every decision and story slice in the epic spec |

   Anything else you built that a user would notice goes at the end, as `Added · <what it does>`.
2. **Choose the evidence for each**, by the surface it shows on ([Choosing evidence](#choosing-evidence)).
   One capture can serve several criteria.
3. **Start the doc with its coverage table**, before capturing anything: it is your shot list.
4. **Capture**, one `##` section per journey or surface, named as the table names it. A UI flow gets
   every meaningful step; a CLI or API change gets every command, flag, rule or endpoint it touched.
5. **Look at every capture.** Open each PNG, a mid-clip frame of each GIF, and each output block, and
   confirm it shows what its row claims. If it shows the wrong behavior, that's a bug: write the
   failing test, fix the code, capture again.
6. **Reconcile.** Reread the source list, not your table: every criterion has a row, every link lands
   on a section that shows it, and every *Not shown* row still meets the bar below.
7. **Finish.** `verify` the doc, delete throwaway capture specs, stop any server you started, commit,
   and link the doc in the PR with `pr-link`.

When a later commit changes what a criterion shows, recapture it and fix its row in the same push.

## The coverage table

It goes under a short intro that links the source: a story's spec at the archived path it has once the
PR merges, an epic's where it already sits (epic specs are never archived). With no spec, say what the
rows come from: the agreed plan, or the bug report.

```bash
DOC=docs/demos/<feature>/<name>.md
npm run demo -- init "$DOC" "<what the change does>"
npm run demo -- note "$DOC" <<'NOTE'
<one-paragraph intro>

Spec: [ABC-12](../../specs/archive/ABC-12.html)

## Coverage

| Criterion | Shown by |
| --- | --- |
| AC1 · a thread's messages collapse to one row | [At rest](#at-rest) |
| AC2 · re-tiering a thread writes one correction | [Change tier](#change-tier) |
| AC3 · the other rows' baselines don't move | Not shown: the claim is that nothing differs; pinned by the `post-row.stories.tsx` snapshots |
NOTE
```

- **One row per criterion, in the source's order.** Don't merge or drop rows: a gap the reviewer can
  see is worth more than a tidy table.
- **Cite the id and paraphrase it**, so the doc reads without the spec open. A criterion with no id is
  quoted instead: trim it to the words that carry it, and skip the paraphrase.
- **Link the section** whose evidence shows it, or one per half for a two-part criterion. Edit rows by
  hand as the captures change shape.
- **`Not shown` is only for a criterion with nothing to observe**: no screen, response, stored row or
  command output would differ, as with a refactored internal or a claim that something is unchanged.
  Say why, and name the test or snapshot that pins it; if none does, write it first. Awkward setup is
  not a reason: a 400 is one `curl`, "a retry creates no second item" is a row count after two
  requests, and a race is two clients in one script.

## Choosing evidence

| What changed | Evidence |
| --- | --- |
| Motion: a fade, slide, expand, any transition or keyframe | A **GIF**, always. If motion is the whole change, the GIF alone; a frame timeline (`debug-animations`) only supplements it. |
| Timing: an optimistic close, a debounce, a spinner | A **GIF** with the request slowed, so the in-between state is on screen |
| An interaction or state change: a card moves, a panel opens | The **live journey**, a still per step: before → action → after. A Storybook still shows a state renders, not that the app gets there. |
| Anything else you can see: a component, layout, copy, a formatted value | A **screenshot** of the exact state, in the view and with the data it affects |
| A committed Storybook baseline moved | Also embed the gate's **diff image** and approve the baseline (`storybook` skill, §7) |
| No visual surface: a route, query, migration, CLI | **`exec`** output: the request and its response, the query result, the command's output |

- **Never test-suite output**, even when the spec asks for it: the gates already ran it, and it shows
  the reviewer nothing they can see. Trimming test output to look presentable is the warning sign.
- **Never "in principle" evidence for what a screen shows.** A `node -e` snippet, or a script that
  imports the real function and prints its result, proves the math, not that the app uses it.
  Screenshot the screen. Harness output is for what never reaches one: a request a Worker sends, a row
  it stores, a Telegram message, a written file.
- **Reproduce the real condition.** A bug that needs a timezone, locale, date or flag is shot under it.
- **A bug fix shows before and after** the fix.
