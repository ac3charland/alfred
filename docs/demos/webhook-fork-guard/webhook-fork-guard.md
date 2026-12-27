---
branch: claude/webhook-fork-guard
---

# A stranger's pull request can no longer move a ticket

*2026-12-27T05:44:46.118Z*

The repo is public, so anyone can open a pull request from a fork, with any `alfred` block in its
description. GitHub signs the delivery either way, and the webhook Worker acted on the block without
checking whose PR it was. Now only a PR from the repo's own branches moves a ticket.

`fork-replay.mjs` sends signed deliveries to the shipping Worker, with one in-memory ticket standing in
for the database. The rows come from the bug report: a stranger could change a ticket's status.

## Coverage

| Criterion | Shown by |
| --- | --- |
| "a stranger could open a PR with an `alfred` block naming one of your tickets and change its status" | [Before](#before), [After](#after) |
| Same cause · the stranger's PR replaces the ticket's PR link, so Review PR opens theirs | [Before](#before), [After](#after) |
| Same cause · spike and refinement PRs | [After](#after), "The other phases" |
| Same cause · the fork is deleted, so GitHub no longer says where the branch was | [After](#after), third block |
| Your own PRs still move their tickets | [After](#after), last block |

## Before

The same script on `main` before the fix, first block only. Opening a PR swaps the ticket's link for
the stranger's, and closing it sends the ticket back to Ready for Dev:

    A stranger's PR names a ticket that is in review
      before: ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60
      implementation PR 666 opened from stranger/alfred
        answered 200 {"ok":true,"tickets":["ALF-42"],"state":"ready_for_review"}, database requests: 1
        ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/666
      implementation PR 666 closed from stranger/alfred
        answered 200 {"ok":true,"tickets":["ALF-42"],"state":"ready_for_dev"}, database requests: 1
        ALF-42 is ready_for_dev, its PR link https://github.com/ac3charland/alfred/pull/666

## After

```bash
node --no-warnings docs/demos/webhook-fork-guard/fork-replay.mjs
```

```output

A stranger's PR names a ticket that is in review
  before: ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60
  implementation PR 666 opened from stranger/alfred
    answered 200 {"ignored":"pull request from another repository"}, database requests: 0
    ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60
  implementation PR 666 closed from stranger/alfred
    answered 200 {"ignored":"pull request from another repository"}, database requests: 0
    ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60

The other phases
  before: ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60
  spike PR 667 opened from stranger/alfred
    answered 200 {"ignored":"pull request from another repository"}, database requests: 0
    ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60
  refinement PR 668 closed from stranger/alfred
    answered 200 {"ignored":"pull request from another repository"}, database requests: 0
    ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60

The stranger deletes the fork, which closes the PR
  before: ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60
  implementation PR 666 closed from deleted fork
    answered 200 {"ignored":"pull request from another repository"}, database requests: 0
    ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/60

Your own PR, from the repo's own branch
  before: ALF-42 is in_development, its PR link none
  implementation PR 70 opened from ac3charland/alfred
    answered 200 {"ok":true,"tickets":["ALF-42"],"state":"ready_for_review"}, database requests: 1
    ALF-42 is ready_for_review, its PR link https://github.com/ac3charland/alfred/pull/70
  implementation PR 70 closed from ac3charland/alfred
    answered 200 {"ok":true,"tickets":["ALF-42"],"state":"done"}, database requests: 1
    ALF-42 is done, its PR link https://github.com/ac3charland/alfred/pull/70
```
