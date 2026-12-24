---
branch: claude/conflict-notify-action
---

# Flag open PRs that a merge to main puts in conflict

*2026-12-24T20:37:10.784Z*

GitHub sends no event when a merge to main puts another PR in conflict, so a session watching that PR never hears about it. This Action runs on every push to main, and on every push to a PR, and puts a failed `merge-conflict` check on a PR that no longer merges. A failed check does wake a subscribed session. The rows come from the plan agreed in the session.

## Coverage

| Criterion | Shown by |
| --- | --- |
| A merge to main that conflicts with an open PR flags that PR, and only that PR | [Five pushes](#five-pushes) |
| A watching session is woken once per conflict, not on every merge | [Five pushes](#five-pushes), third push |
| A fix that was already out of date when pushed is flagged at once | [Five pushes](#five-pushes), fourth push |
| Pushing a good fix clears the flag | [Five pushes](#five-pushes), fifth push |

## Five pushes

The real CLI, against real git repos and a local stand-in for GitHub's API. The first three are pushes to main; the last two are pushes to PR #1.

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
    | This pull request no longer merges into `main`. Update the branch from `main` and resolve:
    | 
    | - `greeting.txt`
  log: #1: conflicts in greeting.txt
  log: #2: merges cleanly
  exit 0

== main moves again while #1 is still in conflict
  log: #1: still conflicts, already flagged
  log: #2: merges cleanly
  exit 0

== #1 pushes a fix, but main had already moved past it
  POST merge-conflict = failure on #1: Conflicts with main
    | This pull request no longer merges into `main`. Update the branch from `main` and resolve:
    | 
    | - `greeting.txt`
  log: #1: conflicts in greeting.txt
  exit 0

== #1 pushes an up-to-date fix
  log: #1: merges cleanly
  exit 0
```
