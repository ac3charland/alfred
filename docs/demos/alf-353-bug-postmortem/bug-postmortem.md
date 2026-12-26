---
branch: claude/wonderful-thompson-bnlgvn
---

# Bug-fix sessions run a postmortem (ALF-353)

*2026-12-24T15:44:07.694Z*

ALF-353: once a bug-fix session's fix is green, and before it opens its PR, it now dispatches a report-only Opus subagent that traces the bug back to the commit and pull request that introduced it, works out why the skills, steering (CLAUDE.md) and back-pressure (tests, lints, checks) let it through, and proposes concrete prevention changes. The lead verifies and applies them in the bug PR, raises any too big for it, and commits a blameless write-up under docs/postmortems/. The step lives in the bug launch prompt (built by buildBugUrl) and points at the bug skill, whose new 'The postmortem' section owns the brief, the triage and the write-up's shape.

## The bug launch prompt, built by the real link builder

Step 6 is new: after the root-cause fix (5), before the PR opens (7). The pre-PR self-check (8) now also confirms the postmortem is committed. The implementation and skip-refinement lanes carry no postmortem step — only a bug has a regression to trace.

```bash
node --no-warnings docs/demos/alf-353-bug-postmortem/print-postmortem-step.mjs
```

````output
=== the bug launch prompt, end to end ===
ALF-42: Bug: the capture box keeps its draft after submit

You are fixing the BUG ALF-42. This is a BUG-FIX session: there is no plan to read and no spec to write — reproduce the defect, prove it with a failing test, then fix it, all in this one session.

1. Ground yourself first: skim the repo and honor its own conventions — read any CONTRIBUTING or CLAUDE.md — and work from the code that already exists.
2. REPRODUCE the bug before you change anything, and tell me what you found: the behaviour you actually see, the behaviour you expected, and the code responsible. If you cannot reproduce it, or the report below doesn't pin down what's broken, ASK ME HERE rather than guessing at a fix — you don't need to guess, I'm in this tab.
3. Follow the bug skill at `.claude/skills/bug/SKILL.md` (it auto-loads in a bug-fix session) — it owns this repo's conventions for reproducing, pinning and fixing a defect. If the skill is absent, follow the repo's own testing conventions.
4. Pin the bug with a FAILING test first: one that fails for the reason the bug exists, and passes once it's fixed. A test written after the fix proves only that the code does what it now does.
5. Fix the ROOT CAUSE, not the symptom, and keep the fix minimal — this defect and whatever else is broken for the same reason, nothing more. If you find adjacent bugs, tell me rather than folding them in.
6. Once the fix is green, before you open the PR, run a POSTMORTEM: spawn a subagent with its model set to Opus (`model: "opus"`), report-only, to trace the bug back to the commit and pull request that introduced it, work out why our skills, steering (CLAUDE.md) and back-pressure (tests, lints, checks) let it through, and propose concrete changes that would stop it happening again. Dispatch it in the background and wait for its completion notification. Then verify each proposal, apply the ones that hold up in this PR, raise any too big for it with me, and commit the write-up under `docs/postmortems/`. Follow the bug skill at `.claude/skills/bug/SKILL.md` where present — it owns how to brief it and what the write-up holds.
7. When done, open a pull request whose description carries this machine-readable block verbatim — a CI check enforces it, so reproduce the fence exactly:

```alfred
alfred-ticket: ALF-42
phase: implementation
```

8. Before opening the PR, confirm the test you wrote now passes, the rest of the suite is green, the postmortem is committed, and the block above is reproduced exactly.
9. Once the PR is open, run ONE round of adversarial review: spawn a subagent with its model set to Opus (e.g. the Agent tool's `model: "opus"` — left unset, it typically inherits yours), whatever model you are yourself, to review the PR antagonistically — briefed without your reasoning, and report-only (no edits, commits, or pushes). Dispatch it in the background (the Agent tool's default) and wait for its completion notification — don't poll for it, predict its report, or end your turn as if done; that wait is your own work, not a check-in. Fix the in-scope findings you verify as legitimate and push; raise real but out-of-scope ones with me rather than widening the diff. Then add an "Adversarial review" section to the PR description listing each finding and what you did with it (fixed, declined and why, or raised with me), leaving the alfred block intact. Follow the adversarial-review skill at `.claude/skills/adversarial-review/SKILL.md` where present — it owns how to brief the reviewer and triage its findings. If the ticket context below says otherwise (more rounds, or none), follow it.
Once this PR is open, don't proactively schedule a check-in on it (a wakeup, timer, or recurring job polling it, its CI, or its deploy) — left running that's tokens spent finding nothing new. Do respond when a CI failure or comment actually reaches you, via an event subscription (e.g. subscribe_pr_activity) rather than a timer. (Pacing your own work before this PR exists — waiting out a slow check, say — is unaffected and fine.)


Context (from the ticket):
Only on mobile Safari.

=== which code lanes carry a postmortem step ===
buildBugUrl: yes
buildImplementationUrl: no
buildBypassUrl: no
````

## The bug skill's postmortem section

The procedure the prompt step defers to: brief (with the diagnosis, unlike the adversarial reviewer), trace, the three layers, prevention ranked gate > convention > gotcha, apply, and the write-up.

```bash
sed -n '/^## The postmortem/,/^## The PR/p' .claude/skills/bug/SKILL.md | sed '$d'
```

```output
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
```
