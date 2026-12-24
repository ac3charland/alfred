---
name: bug
description: >
  Describes the bug-fix workflow for a `Bug: …` story — the one session that takes a defect from
  report to merged fix, and its postmortem tracing the bug to the PR that introduced it. Read
  whenever you're handed a bug: a bug-fix session, a story titled `Bug: …`, or a prompt asking you
  to reproduce and fix a defect or run a bug postmortem. Trigger on: "fix the bug", "bug-fix
  session", "reproduce the bug", "root cause", "regression test", "it used to work",
  "bug postmortem", "which PR broke this", or a bug launch prompt. For work built from a committed
  spec use the implement-spec skill; for a research question, the spike skill.
---

# Bug fix

> This skill is **dropped into each project repo** at `.claude/skills/bug/SKILL.md`.
> A bug-fix session triggered by our agent orchestrator (alfred) auto-loads it; the launch prompt
> also points here. It's a committed convention so fixes are consistent and the orchestrator's
> webhook Worker can rely on the PR shape.

You are in a **bug-fix** session for a `Bug: …` story. A bug skips refinement for the same reason
a spike does — there is nothing worth specifying until you know what is actually broken — but
where a spike ends in a document, this session ends in **code**: a test that was red for the
bug's reason, the fix that turned it green, and a closed gap — the skill, rule, or gate change
that keeps the next session from writing the same bug.

**Before you change anything:** ground yourself in this repo (skim the structure, read any
`CONTRIBUTING`/`CLAUDE.md`), then **reproduce the bug**. If you can't, say so and ask the human —
they launched this session and are in the tab. A fix for a defect you never observed is a guess
wearing a diff.

## The loop

1. **Reproduce.** Get the wrong behaviour to happen on demand — a failing command, a request, a
   click path. Report what you found: what you see, what you expected, and the code responsible.
   If reading the code doesn't explain it, work it with the `debugging` skill before you guess.
2. **Pin it red.** Write the test that fails *because* the bug exists, at the tightest level that
   captures it (unit → Storybook play → E2E, in that order of preference). **Watch it fail**, and
   read the failure: a test that passes before the fix is testing something else.
3. **Fix the cause** — located per the `debugging` skill, not guessed. Then watch the same test go
   green. A fix that doesn't turn it green sends you back there, not to a second patch on top.
4. **Check the blast radius.** Run the repo's own checks and re-read the diff for anything else
   that relied on the broken behaviour.
5. **Demo the fix**, before and after, where the repo calls for a demo (here, the `create-demo` skill).
6. **Run the postmortem** ([below](#the-postmortem)) once the fix is committed and green, and
   commit its prevention changes and write-up.
7. **Open the PR as a draft** with the `alfred` block below, linking the postmortem.
8. **Dispatch the adversarial reviewer.** Spawn a subagent with its model set to Opus — the Agent
   tool's `model: "opus"`, whatever model you are — briefed per the adversarial-review skill's
   checklist — it owns what the brief holds, the demo doc among them — but not your diagnosis: it
   judges whether the fix hits the root cause before it reads the postmortem. Tell it
   to report only. Dispatch it in the background and wait for its completion notification (the
   adversarial-review skill says how) — that wait is your own work, not a check-in.
9. **Repair.** Verify each finding against the code. Fix the in-scope legitimate ones — a new
   defect gets its own red test first — raise adjacent bugs with the human (they're new stories),
   and decline the rest only with evidence. Push through the normal gates.
10. **Record the round.** Add an *Adversarial review* section to the PR description — every
    finding with its disposition — leaving the `alfred` block intact, then mark the PR ready for
    review.

One review round unless the ticket context says otherwise.

## The postmortem

The fix closes this bug; the postmortem closes the gap it came through. Spawn a subagent with
`model: "opus"` in the background and wait for its completion notification. Unlike the reviewer,
brief it **with** your diagnosis — it traces a known root cause, it doesn't re-judge one: the bug
report, the root cause, the fix commit(s), and the regression test's path. Report only: no edits,
commits, pushes, or GitHub comments; history experiments go in a scratch worktree (`git worktree
add`), never the checkout. Its job, in its report:

1. **Origin.** The commit that introduced the defect — `git log -L`/`-S` or blame on the lines
   the fix changed, or `git bisect run` with the regression test — and its PR (`gh api
   repos/<owner>/<repo>/commits/<sha>/pulls`): what that PR set out to do, its spec, tests, demo,
   and review. Cloud checkouts are shallow: `git fetch --unshallow` before tracing. No PR (a
   direct push, the initial import, an upstream or environment change) is a finding, not a dead
   end.
2. **Why it got through**, per layer: **steering** (a skill or CLAUDE.md missing, wrong, or never
   triggered for that session), **back-pressure** (no test, type, lint, or check could fail on it,
   or one was weakened), **review** (the spec, the reviewer, or the merge missed it). Blameless —
   what the system allowed, not who erred.
3. **Prevention**, each naming its file and concrete text or rule, strongest first: a gate beats
   a convention, a convention beats a gotcha line. "No change warranted" is a complete answer for
   a true one-off; a manufactured rule costs every future session.

**Apply** what verifies, triaged to the adversarial-review skill's bar: skill edits per the
`compounding-learning` skill, a new test, lint rule, or check per the `backpressure` skill — the
deliberate rule change CLAUDE.md allows, not a reaction to a red check. Raise one too big for a
bug PR (a new linter, a cross-cutting refactor) with the human as a new story.

**Write it up** at `docs/postmortems/<YYYY-MM-DD>-<ref>-<slug>.md` (lowercase ref), blameless and
lean: a summary (bug and root cause), the origin (commit and PR, linked), why it got through (one
line per layer), and prevention (each change applied with its file, declined with why, or
raised).

## The PR

A bug's PR is an **implementation** PR, opened **as a draft** — the ticket goes `in_development →
in_agent_review` when it opens, `→ ready_for_review` when you mark it ready and `→ done` when it
merges, exactly as an ordinary story's does. So the block carries `phase: implementation`, and
**no `spec-path`**: the postmortem isn't a spec, and naming one would point at a file that doesn't
exist.

````markdown
```alfred
alfred-ticket: <REF>
phase: implementation
```
````

## Rules

- **The failing test comes first, and it is not optional.** It's what makes the fix a fix rather
  than a change: it proves the defect was real, proves the patch addresses *it*, and stops the
  same regression landing again. A test written after the code passes only proves the code does
  what it now does. If a bug is genuinely untestable (a build script, a one-line config typo),
  say so in the PR description rather than skipping the step silently.
- **Fix the root cause, not the symptom.** Trace the wrong value back to where it was first
  wrong. Clamping a `NaN` at the render site leaves the bug alive one layer up, and the next
  ticket is the same bug wearing different clothes.
- **Keep the blast radius small.** The fix covers this defect and whatever else is broken for the
  same reason — nothing more. Found an adjacent bug? Tell the human; it's a new story, not a
  bigger diff. Refactors that "clean up while we're in here" hide the fix from its reviewer.
- **Nothing to archive.** There's no committed spec behind a bug, so — unlike an implementation
  PR — nothing is git-moved into `docs/specs/archive/`, and the `alfred-frontmatter` check has no
  archive rule to satisfy here.
- **One story per bug PR.** Iteration happens in review comments on that PR.
- **Don't proactively schedule a check-in on the PR.** CLAUDE.md's "No scheduled
  check-ins" rule applies here — once the PR is open, respond to CI failures or comments
  that reach you, but don't poll for them on a timer.
- **Say so when it isn't a bug.** If the behaviour turns out to be correct, already fixed, or a
  feature request wearing a `Bug:` prefix, stop and tell the human. Closing a story as
  "not a bug" is a real outcome; inventing a defect to justify the session is not.
