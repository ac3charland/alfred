---
name: shepherd
description: >
  Describes how a session shepherds its own pull request between opening it and merge: PR activity
  subscriptions, CI failures, review comments, merge conflicts with main, and check-ins. Read
  right after opening a PR, before subscribing to it or scheduling anything about it, and whenever
  a PR event or check-in wakes you. Trigger on: "shepherd the PR", "watch the PR", "babysit",
  "autofix", "monitor merges to main", "fix the conflicts", "check back on it",
  subscribe_pr_activity, send_later, ScheduleWakeup. Pairs with the adversarial-review skill,
  which owns the review round.
---

# Shepherding a PR

> This skill folder is **dropped into each project repo** at `.claude/skills/shepherd/`. Every
> launch prompt from our agent orchestrator (alfred) points here.

Once your PR is open, **events wake you; you don't go looking.** Repeated polling spends tokens
finding nothing new. If the human hasn't responded, there is nothing to do, and they'll nudge you.

**This replaces the harness's own schedule.** The message you get on subscribing may tell you to keep
a safety-net check-in and re-arm it every few hours. Don't: the human has settled on the limit below.
The rest of that message (what to do about red CI, reviews and approvals) still applies.

A stricter instruction from the human ("no check-ins", "don't watch it") wins over anything here.

## Contents

- [When the PR opens](#when-the-pr-opens)
- [When something wakes you](#when-something-wakes-you)
- [Fixing a conflict](#fixing-a-conflict)
- **scripts/**
  - [wait-for-conflict.mjs](./scripts/wait-for-conflict.mjs): waits in the background for a merge
    that conflicts with your branch
  - [wait-for-conflict.test.mjs](./scripts/wait-for-conflict.test.mjs)

## When the PR opens

1. **Subscribe** to its activity (`subscribe_pr_activity`), without asking first. No subscription
   tool? Tell the human the PR is unwatched.
2. **Start the conflict watcher.** GitHub sends no event when another branch's merge puts yours in
   conflict, so the subscription can't tell you. From the PR's checkout, run this with Bash's
   `run_in_background: true` and `timeout: 7200000` (add the base branch as an argument if it isn't
   `main`):

   ```bash
   node .claude/skills/shepherd/scripts/wait-for-conflict.mjs
   ```

   It fetches the base every minute and exits only when there's something to act on, so waiting
   costs no tokens. Don't use Monitor for this: it wakes you at every expiry.
3. **Schedule one check-in, at most** (`send_later`), no more than an hour out, in case the
   subscription drops an event. It's one per PR: never recurring, never rescheduled, and a new push
   doesn't earn another.

Then end your turn. The adversarial-review wait and pacing your own unfinished work (a slow check,
a build) aren't check-ins, and none of this limits them.

## When something wakes you

- **CI failure:** find the cause and fix it in the code, through the normal gates. If it isn't
  yours (already red on main, an outage), say so instead of patching around it.
- **Comment or review:** verify the claim, then fix it or answer it. Raise a request that widens
  the PR with the human first.
- **`CONFLICT` from the watcher:** [fix it](#fixing-a-conflict).
- **`LANDED`, or the PR merged or closed:** unsubscribe, stop the watcher, cancel a pending
  check-in.
- **`WATCH FAILED`:** fix what it names and restart it once; if it fails again, tell the human.
- **The check-in:** look once at CI, unanswered comments and mergeability. Act on what you find;
  otherwise end your turn.
- **The watcher timed out:** end your turn. Restarting it on every expiry is polling.

After any wake that made you push, update the PR description, and restart the watcher if it's no
longer running.

## Fixing a conflict

1. Confirm the PR is still open and the checkout is clean, then `git fetch origin main`.
2. Read the commits the watcher named, and their PR, to learn what the other side was *for*.
3. Rebase onto `origin/main` (or merge, if the repo's convention says so), keeping **both** intents.
   Taking one side wholesale silently reverts someone's merged work. Regenerate lockfiles and
   generated files rather than hand-merging them.
4. Run the checks. Two changes can merge cleanly as text and still break each other.
5. Push (`--force-with-lease` after a rebase).
   A force-push turns auto-merge off, so re-enable it if it was on.

**Ask the human when the two sides disagree about behaviour**, rather than choosing a winner. Only
rebase a branch you own; on anyone else's, report the conflict.
