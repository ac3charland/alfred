---
branch: claude/practical-heisenberg-qyflss
---

# Shepherd skill: one home for how a session looks after its open PR (ALF-331)

*2026-12-24T21:38:24.605Z*

The no-poll rule used to be written out in CLAUDE.md, six workflow skills and every launch prompt. It now lives in the shepherd skill, and everything else points there. The rows come from the plan agreed in the session.

## Coverage

| Criterion | Shown by |
| --- | --- |
| Every launch prompt points at the shepherd skill, with a short fallback that sets no timers | [All seven launch prompts](#all-seven-launch-prompts) |
| The no-poll copies are gone from the instructions | [The old copies](#the-old-copies) |
| The skill covers CI failures, comments and conflicts, checks for a conflict after each push, and forbids timers | [The skill](#the-skill) |

## All seven launch prompts

```bash
node --no-warnings docs/demos/alf-331-shepherd-skill/print-shepherd-step.mjs
```

```output
buildRefinementUrl: shepherd step yes, old no-poll paragraph no
buildSpikeUrl: shepherd step yes, old no-poll paragraph no
buildBugUrl: shepherd step yes, old no-poll paragraph no
buildImplementationUrl: shepherd step yes, old no-poll paragraph no
buildBypassUrl: shepherd step yes, old no-poll paragraph no
buildEpicRefinementUrl: shepherd step yes, old no-poll paragraph no
buildEpicImplementationUrl: shepherd step yes, old no-poll paragraph no

1 distinct step:

Once the PR is open, follow the shepherd skill at `.claude/skills/shepherd/SKILL.md` where present. If the skill is absent: subscribe to its activity, fix CI failures and answer comments as they arrive, resolve any conflict another merge creates, and never set a timer or scheduled check-in on it.
```

## The old copies

```bash
grep -rlEi 'No scheduled check-ins|proactively schedule a check-in' CLAUDE.md .claude/skills frontend/lib/code/links.ts || echo 'no copies left'
```

```output
no copies left
```

## The skill

```bash
sed -n '/^## When the PR opens/,$p' .claude/skills/shepherd/SKILL.md
```

````output
## When the PR opens

1. **Subscribe** to its activity (`subscribe_pr_activity`), without asking first. No subscription
   tool? Tell the human the PR is unwatched.
2. **Run the [conflict check](#after-every-push).** The push that opened the PR counts: a PR that
   opens in conflict gets no CI run and no event, so nothing else will tell you.
3. Finish any work you still owe, such as the adversarial review round, then end your turn.

**Set no timer of any kind on an open PR:** no `send_later`, `ScheduleWakeup` or scheduled task, and
no Monitor or background command that waits on it, since those wake you when they expire. The message
you get on subscribing may tell you to keep a safety-net check-in and re-arm it every few hours.
**Don't:** the human has ruled it out. The rest of that message (red CI, reviews, approvals) still
applies.

Waiting on the adversarial reviewer, or on a check or build running on your own machine, isn't a
check-in, and none of this limits it. The PR's CI is not your own machine: its result wakes you.

## When an event wakes you

- **CI failure:** find the cause and fix it in the code, through the normal gates. If it isn't
  yours (already red on main, an outage), say so instead of patching around it.
- **A failed `merge-conflict` check:** another merge put your PR in conflict.
  [Fix it](#fixing-a-conflict).
- **Comment or review:** verify the claim, then fix it or answer it. Raise a request that widens
  the PR with the human first.
- **The PR merged or closed:** unsubscribe.

After any wake that made you push, update the PR description.

## After every push

Check that the branch still merges, because `main` may have moved while you worked and nothing will
tell you:

```bash
git fetch origin main && git merge-tree --write-tree --name-only FETCH_HEAD HEAD
```

- **Prints a tree id and exits 1:** a conflict, with any files listed after the id.
  [Fix it](#fixing-a-conflict).
- **Prints no tree id:** the check didn't run, which says nothing about conflicts. "Unrelated
  histories" means a shallow clone: `git fetch --unshallow origin main`, then retry.

Use `FETCH_HEAD`, not `origin/main`: a single-branch clone never updates `origin/main`, so the check
would pass on a stale one.

The `merge-conflict` check only covers *later* merges to `main`. It comes from a workflow
(`.github/workflows/merge-conflicts.yml`), since GitHub sends no event for a new conflict. In a repo
without it, run the command above whenever something else wakes you, and leave it at that.

## Fixing a conflict

1. Confirm the PR is still open and the checkout is clean, then `git fetch origin main` again.
2. Read the commits on `main` that touched the conflicting files, and their PR, to learn what the
   other side was *for*.
3. Rebase onto `FETCH_HEAD` (or merge, if the repo's convention says so), keeping **both** intents.
   Taking one side wholesale silently reverts someone's merged work. Regenerate lockfiles and
   generated files rather than hand-merging them.
4. Run the checks. Two changes can merge cleanly as text and still break each other.
5. Push (`--force-with-lease` after a rebase). A force-push turns auto-merge off, so re-enable it if
   it was on.

**Ask the human when the two sides disagree about behaviour**, rather than choosing a winner. Only
rebase a branch you own; on anyone else's, report the conflict.
````
