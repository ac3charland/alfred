---
branch: claude/practical-heisenberg-qyflss
---

# Shepherd skill: one home for how a session looks after its open PR (ALF-331)

*2026-12-24T19:07:19.100Z*

The no-poll rule used to be written out in CLAUDE.md, six workflow skills and every launch prompt. It now lives in the shepherd skill, and everything else points there. The new policy: subscribe, react to events, watch for conflicts with main, and schedule at most one check-in, no more than an hour out.

## The conflict watcher

GitHub sends no event when someone else's merge puts a PR in conflict. The skill's script waits for that in the background and exits only when there is something to fix. Here it runs against real git repos.

```bash
bash docs/demos/alf-331-shepherd-skill/conflict-scenario.sh
```

```output
after an unrelated merge: still waiting, 0 bytes of output
after a conflicting merge: exited 0 with

CONFLICT: our-pr no longer merges cleanly into origin/main.
Files:
  greeting.txt
Commits on origin/main that touched them:
  f9a8a03 feat: their greeting
```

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

Once the PR is open, follow the shepherd skill at `.claude/skills/shepherd/SKILL.md` where present. If the skill is absent: subscribe to its activity, fix CI failures and answer comments as they arrive, resolve any conflict another merge creates, and schedule at most one check-in, no more than an hour out, never a recurring one.
```

## The old rule is gone from the instructions

```bash
grep -rlEi 'No scheduled check-ins|proactively schedule a check-in' CLAUDE.md .claude/skills frontend/lib/code/links.ts || echo 'no copies left'
```

```output
no copies left
```
