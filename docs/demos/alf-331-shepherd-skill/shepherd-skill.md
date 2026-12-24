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
| The skill covers CI failures, comments and conflicts, and forbids timers | [The skill](#the-skill) |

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
sed -n '/^## When the PR opens/,/^## Fixing/p' .claude/skills/shepherd/SKILL.md | sed '$d'
```

```output
## When the PR opens

**Subscribe** to its activity (`subscribe_pr_activity`), without asking first, then end your turn. No
subscription tool? Tell the human the PR is unwatched.

**Set no timer of any kind on an open PR:** no `send_later`, `ScheduleWakeup` or scheduled task, and
no Monitor or background command that waits on it, since those wake you when they expire. The message
you get on subscribing may tell you to keep a safety-net check-in and re-arm it every few hours.
**Don't:** the human has ruled it out. The rest of that message (red CI, reviews, approvals) still
applies.

Waiting on the adversarial reviewer, or pacing your own unfinished work (a slow check, a build),
isn't a check-in, and none of this limits it.

## When an event wakes you

- **CI failure:** find the cause and fix it in the code, through the normal gates. If it isn't
  yours (already red on main, an outage), say so instead of patching around it.
- **A failed `merge-conflict` check:** another merge put your PR in conflict.
  [Fix it](#fixing-a-conflict).
- **Comment or review:** verify the claim, then fix it or answer it. Raise a request that widens
  the PR with the human first.
- **The PR merged or closed:** unsubscribe.

After any wake that made you push, update the PR description.

GitHub itself sends no event for a new conflict. The `merge-conflict` check comes from a workflow
(`.github/workflows/merge-conflicts.yml`); in a repo without it, check that your branch still merges
whenever something else wakes you, and leave it at that.
```
