---
branch: claude/conflict-notify-action
---

# Flag open PRs that a merge to main puts in conflict

*2026-12-24T20:37:10.784Z*

GitHub sends no event when a merge to main puts another PR in conflict, so a session watching that PR never hears about it. This Action runs on every push to main and puts a failed `merge-conflict` check on each open PR that no longer merges. A failed check does wake a subscribed session. The rows come from the plan agreed in the session.

## Coverage

| Criterion | Shown by |
| --- | --- |
| A merge to main that conflicts with an open PR flags that PR, and only that PR | [Four pushes to main](#four-pushes-to-main) |
| A watching session is woken once per conflict, not on every merge | [Four pushes to main](#four-pushes-to-main), third push |
| Pushing the fix clears the flag | [Four pushes to main](#four-pushes-to-main), fourth push |

## Four pushes to main

The real CLI, against real git repos and a local stand-in for GitHub's API.

```bash
node docs/demos/merge-conflict-check/scenario.mjs
```

```output

== main gets an unrelated merge
  log: #1: merges cleanly
  log: #2: merges cleanly
  exit 0

== main gets a merge that clashes with #1
  POST merge-conflict = failure on #1: Conflicts with main
    | A merge to `main` put this pull request in conflict. Update the branch from `main` and resolve:
    | 
    | - `greeting.txt`
  log: #1: conflicts in greeting.txt
  log: #2: merges cleanly
  exit 0

== main moves again while #1 is still in conflict
  log: #1: still conflicts, already flagged
  log: #2: merges cleanly
  exit 0

== #1 is rebased and pushed, then main moves again
  log: #1: merges cleanly
  log: #2: merges cleanly
  exit 0
```
