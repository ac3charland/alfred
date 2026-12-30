# Postmortem: a stranger's pull request could move a ticket

**Status:** fixed 2026-12-27 · **Severity:** medium: anyone could change a ticket's status and PR
link, nobody did · **Format:** blameless

## Summary

The GitHub webhook Worker checked that a delivery came from GitHub, then acted on the `alfred` block
in the PR's description, whoever had written it. The repo is public, so anyone can open a PR from a
fork. One naming a ticket could change its status and replace its PR link, so **Review PR** opened the
stranger's PR. Merging was never possible for them.

**Root cause:** GitHub's signature says who sent the delivery. It was taken to mean the author could be
trusted.

**Used by anyone?** Not in this repo: all 514 PRs opened so far come from its own branches. Other
project repos that send to the same Worker weren't checked.

## Origin

`cba06a4b`, in [PR #69](https://github.com/ac3charland/alfred/pull/69), built the Worker from section
13 of the [code module spec](../specs/code-module/code-module-spec.md). The spec said that rejecting a
bad signature means "status can't be forged", and the code did what it said. Whether the repo was
already public that day (2026-06-15) is unknown.

## Why it got through

- **Steering:** the spec made the false claim. `CLAUDE.md` says the repo is public, but only as a
  warning about what we publish, not about what strangers can send.
- **Back-pressure:** nothing could fail. The payload type had no field for the PR's branch, so neither
  the types nor a test fixture could describe a fork.
- **Review:** PR #69 merged 31 minutes after opening, with no comments. Later PRs added phases to the
  same handler without asking who could trigger them. The `merge-conflicts` workflow did consider
  forks, and nobody carried the question over to the webhook.

## Prevention

- **Applied, a gate:** the tests under "a PR whose branch is not in this repo" in
  `workers/src/index.test.ts`. The check runs before the description is read, so a new phase gets it
  too.
- **Applied:** sections 13.1 and 13.2 of the code module spec now say what the signature proves and
  what it doesn't.
- **Applied afterwards, a gate:** `linkSessions` in `tools/session-ledger/src/prs.ts` also read any PR's
  description, so a fork's PR could claim a session's ledger row at the next backfill. It now skips
  forks, with tests.
- **Applied afterwards, conventions:** `CLAUDE.md` says strangers can write here too, and the `shepherd`
  skill and launch prompts act only on comments from people with write access.
- **Declined:** a lint rule. There is one webhook, and its tests cover it.
