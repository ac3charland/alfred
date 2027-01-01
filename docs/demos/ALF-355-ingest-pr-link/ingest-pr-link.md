---
branch: claude/busy-faraday-pt8qo7
---

# the wiki header links to the latest knowledge-ingest PR

*2026-12-30T15:01:00.216Z*

Every wiki view now links to the knowledge repo's latest `claude/ingest-*` PR, read from GitHub by the app. Captured from the live app on the E2E harness, whose mock plays GitHub; the rows come from the plan agreed for ALF-355 (there is no spec).

## Coverage

| Criterion | Shown by |
| --- | --- |
| A link at the top of the wiki to the latest ingest PR, picked out while it awaits review | [Awaiting review](#awaiting-review) |
| The newest ingest PR in any state, labelled | [Awaiting review](#awaiting-review), [Settled](#settled) |
| On every wiki view, not only the landing | [On a section, a page and a phone](#on-a-section-a-page-and-a-phone) |
| Only ingest branches count (a newer PR #9 from another branch is skipped) | [Awaiting review](#awaiting-review) |
| Added · no link when there is no ingest PR | [No ingest PR](#no-ingest-pr) |

## Awaiting review

![](ingest-pr-link-image-1.png)

## Settled

![](ingest-pr-link-image-2.png)

![](ingest-pr-link-image-3.png)

## On a section, a page and a phone

![](ingest-pr-link-image-4.png)

![](ingest-pr-link-image-5.png)

![](ingest-pr-link-image-6.png)

## No ingest PR

The repo holds only PR #9, from a non-ingest branch.

![](ingest-pr-link-image-7.png)
