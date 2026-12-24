---
branch: claude/determined-feynman-aqrors
---

# A create-demo workflow that ties each demo to its spec (ALF-58)

*2026-12-24T15:05:31.174Z*

The old `showboat` skill mixed two jobs across 589 lines: running the CLI, and deciding what a demo must show. Its "cover every requirement" rule was prose, so gaps were silent: the demo that shipped with ALF-373 never mentions its second-ping, reply-race or 400/404 criteria. The CLI half stays in `showboat`; the rest is now `create-demo`, a numbered workflow whose first artifact is a table with a row for every criterion.

This story skipped refinement, so the criteria below are the plan agreed in the session.

## Coverage

| Criterion | Shown by |
| --- | --- |
| "showboat skill [is] just for using the CLI" | [Two skills, two jobs](#two-skills-two-jobs) |
| "Workflow should be explicit about steps" | [The steps](#the-steps) |
| "tie demo artifacts to the spec": a coverage table, one row per criterion | [A cold run on ALF-373](#a-cold-run-on-alf-373) |
| "Allow an explicit 'not shown' row", only when nothing is observable | [A cold run on ALF-289](#a-cold-run-on-alf-289) |
| "Add AC1, AC2… to template" | [Criterion ids in the spec template](#criterion-ids-in-the-spec-template) |
| "The adversarial reviewer checks the table against the spec" | [Where the table is used](#where-the-table-is-used) |
| Added · `implement-spec` has a numbered demo step before the PR opens | [Where the table is used](#where-the-table-is-used) |
| Added · the timezone screenshot recipe runs; the old one could not | [A recipe that runs](#a-recipe-that-runs) |

## Two skills, two jobs

Every section heading in each skill. `showboat` holds commands, `verify`, the PR link, the file format and tool maintenance:

```bash
grep '^## ' .claude/skills/showboat/SKILL.md
```

```output
## Running it
## Commands
## Linking the demo in the PR
## How `verify` works (and how to keep it green)
## Markdown format
## Maintaining the tool (gotchas)
```

What to show and how to capture it moved to `create-demo`, with the recipes in files opened only when needed:

```bash
cd .claude/skills/create-demo && grep '^## ' SKILL.md references/*.md
```

```output
SKILL.md:## Contents
SKILL.md:## The workflow
SKILL.md:## The coverage table
SKILL.md:## Coverage
SKILL.md:## Choosing evidence
references/headless.md:## Contents
references/headless.md:## A simple case
references/headless.md:## Database evidence
references/headless.md:## Booting the app to call a route
references/headless.md:## Bundling a Worker module into a harness
references/headless.md:## An npm script against a stand-in server
references/ui-screenshots.md:## Contents
references/ui-screenshots.md:## Storybook: a component in one state
references/ui-screenshots.md:## The live app: a page or a journey
references/ui-screenshots.md:## Timezone, locale and clock
references/ui-screenshots.md:## Before and after a fix
references/ui-screenshots.md:## Gotchas for any still
```

## The steps

The seven steps, by their lead lines:

```bash
grep -oE '^[0-9]\. \*\*[^*]+\*\*' .claude/skills/create-demo/SKILL.md
```

```output
1. **List the criteria.**
2. **Choose the evidence for each**
3. **Start the doc with its coverage table**
4. **Capture**
5. **Look at every capture.**
6. **Reconcile.**
7. **Finish.**
```

## A cold run on ALF-373

A skill's behavior is what an agent does with it. A mid-tier subagent with no view of this session was given the skill and the ALF-373 spec, and told not to open the existing demo. It ran steps 1 to 3; [its table](cold-run-alf-373.md) is committed as written. `rows-vs-criteria.mjs` holds it against the spec:

```bash
node docs/demos/create-demo-workflow/rows-vs-criteria.mjs docs/specs/archive/ALF-373.html docs/demos/create-demo-workflow/cold-run-alf-373.md
```

```output
criteria in the spec:   19
rows for them:          19
added rows:             4
links to no section:    0
not shown:              0
```

The criteria the shipped demo skipped silently each have a row, linked to a planned section:

```bash
grep -E 'second ASAP|drained…|Thread route given' docs/demos/create-demo-workflow/cold-run-alf-373.md
```

```output
| "A second ASAP message in an already-pinged…" · thread still pings | [The second ASAP ping](#the-second-asap-ping) |
| Review focus, "One of the drawn messages was drained…" · it keeps `reply`; the rest clear | [When the thread changes under a verb](#when-the-thread-changes-under-a-verb) |
| Review focus, "Thread route given ids from two threads…" · missing id or stray lead: 400/404, nothing written | [Refused thread requests](#refused-thread-requests) |
### The second ASAP ping
- `exec` a `.mjs` in the demo folder, modelled on `docs/demos/digest-pause/claim-while-paused.mjs`: throwaway Postgres with all migrations, insert an ASAP message, `claim_notifications` and mark sent, insert a second ASAP message on the same `thread_key`, claim again. Print the claimed kinds and counts (one, then one).
```

## A cold run on ALF-289

ALF-289 has a criterion with nothing to observe ("baselines don't move, and check is green") and one that tempts an easy way out (the open link "is not nested inside" the row's button). A second cold agent marked only the first `Not shown`, naming the snapshots that pin it, and planned a capture for the other ([its table](cold-run-alf-289.md)):

```bash
node docs/demos/create-demo-workflow/rows-vs-criteria.mjs docs/specs/archive/ALF-289.html docs/demos/create-demo-workflow/cold-run-alf-289.md
```

```output
criteria in the spec:   15
rows for them:          15
added rows:             13
links to no section:    0
not shown:              1

| "WikiPicks’ Storybook baselines don’t move, and check is green" | Not shown: the claim is that nothing differs, and a green check is the gates' own output; pinned by the Storybook image snapshots of `post-row.stories.tsx`, `WikiNothingTicked`, `WikiTwoTicked`, `WikiSending`, `WikiAllSent` and `WikiPickedAcrossSections` |
```

Both runs also listed what they had to guess at, and the skill was tightened after each. The wording that produced 13 `Added` rows here is one of those: only what a user would notice qualifies now. No third run has tested that last edit.

## Criterion ids in the spec template

The template's acceptance criteria as they render, with ids in the same style as the `D1` decision tags. One series runs on through *Review focus*. The shared house stylesheet is untouched:

![](create-demo-workflow-image-1.png)

![](create-demo-workflow-image-2.png)

## Where the table is used

`implement-spec` now has the demo as a numbered step, between building and opening the PR:

```bash
grep -A1 -E '^[345]\. ' .claude/skills/implement-spec/SKILL.md
```

```output
3. **Build it test-first, pinning every requirement with a test**, so the spec's intent survives
   as executable back-pressure once the document is gone. (CLAUDE.md owns the TDD workflow.)
4. **Demo it against the spec.** Follow the create-demo skill: its coverage table carries a row for
   every acceptance criterion, *Review focus* included.
5. **Archive the spec and open the PR** with its `alfred` block (see below).
6. **Dispatch the adversarial reviewer.** Spawn a subagent with its model set to Opus — the Agent
```

And `adversarial-review` briefs the reviewer to check the table against its source:

```bash
sed -n '/If the doc carries a/,/isn.t spent on the demo alone/p' .claude/skills/adversarial-review/SKILL.md
```

```output
  the repo's demo conventions call for (a UI change shown, not test output). If the doc carries a
  coverage table, check it against that source, not against itself: every criterion has a row, each
  link shows what its row claims, and each *Not shown* row really has nothing to observe and names a
  test that pins it. If the doc doesn't show each required behavior actually happening — or there's no
  demo where the repo owes one — that is the report's **first finding**, ahead of the code findings: a
  diff that reads right can still do the wrong thing. It then finishes the code review; the round
  isn't spent on the demo alone.
```

## A recipe that runs

The old timezone recipe ran its script through `tsx`, which the repo doesn't install (`ERR_MODULE_NOT_FOUND`), and passed the viewport to `BrowserContext.newPage()`, which takes no options, so it was ignored. This shot came from the new reference's snippet, extracted verbatim and run with plain `node` against the served Storybook: a task due today, with the clock at Dec 31 in America/Chicago, at the 1280×200 viewport it asks for.

![](create-demo-workflow-image-3.png)
