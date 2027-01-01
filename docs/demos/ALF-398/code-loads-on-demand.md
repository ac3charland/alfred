---
branch: claude/laughing-franklin-nwl2z4
---

# Code loads open tickets first, and specs and finished history on demand

*2027-01-01T05:01:28.161Z*

The Code module read every ticket with every spec document before it could show anything. It now loads open tickets up front, reads a spec when its ticket, epic or document is opened, and reads finished tickets when a screen needs them. Everything below was captured from the app running against the repo's mock database with invented data.

Spec: [ALF-398](../../specs/archive/ALF-398.html)

## Coverage

| Criterion | Shown by |
| --- | --- |
| AC1 · no page load, refresh or write reply carries spec text | [Page weight](#page-weight) and [Write replies](#write-replies) |
| AC2 · a page load carries no finished ticket | [Open queues](#open-queues) (no finished request is made) |
| AC3 · Dashboard, Needs human action and default Backlog are complete at once | [Open queues](#open-queues) |
| AC4 · notes at once, spec placeholder until the spec lands; same for an epic spec | [Opening a ticket](#opening-a-ticket) and [Epic spec](#epic-spec) |
| AC5 · the phone spec row fills in, then opens the reader | [Phone](#phone) |
| AC6 · reopening a ticket makes no request | [Opening a ticket](#opening-a-ticket) |
| AC7 · recorded sessions appear with the spec, and live | [Opening a ticket](#opening-a-ticket). The live half needs a Realtime push the mock does not model; pinned by `code-store.test.tsx` |
| AC8 · first board visit: open lanes at once, then Done; later controls need no request | [Board history](#board-history) |
| AC9 · ticking Done on Backlog keeps open rows while history loads | [Backlog history](#backlog-history) |
| AC10 · search finds a finished ticket and never says "No matches" while loading | [Search](#search) |
| AC11 · each failed load says so, and Try again recovers | [Board history](#board-history), [Backlog history](#backlog-history), [Search](#search), [Opening a ticket](#opening-a-ticket) |
| AC12 · a ticket reopened or created elsewhere appears on the next move | [Staying current](#staying-current) |
| AC13 · Specs & spikes works with no finished ticket held | [Specs and spikes](#specs-and-spikes) |
| AC14 · a link to a finished ticket opens it; an unknown ref is ignored | [Links](#links) |
| AC15 · a ticket finished elsewhere moves to Done on the next navigation | [Staying current](#staying-current) |
| AC16 · a refresh during a create shows one card | [Create in flight](#create-in-flight) |
| AC17 · a new spec version keeps the old text until it arrives | Not shown: needs a Realtime push the mock does not model; pinned by `code-store.test.tsx`, "keeps the old text up while a new version loads, then shows it" |
| AC18 · more finished tickets than one database page all load | [More than one page](#more-than-one-page) |

## Page weight

A hard load of the Backlog with 320 invented tickets, 20 of them open, each with a 50 KB spec. Every HTML, JSON and server-component response body was summed, on `main` and on this branch.

| | `main` | this branch |
| --- | --- | --- |
| Response bodies | 15.52 MB | 0.20 MB |
| Any spec text in them | yes | no |

## Write replies

The replies to a ticket update and an epic update, as the page received them:

- `PATCH /api/code/ALF-2` returned 200, 531 bytes, no `spec_markdown`.
- `PATCH /api/epics/<epic>` returned 200, 309 bytes, no `spec_markdown`.

## Open queues

Dashboard, Needs human action and the default Backlog. Visiting all three made no request for finished tickets.

![](code-loads-on-demand-image-1.png)

![](code-loads-on-demand-image-2.png)

![](code-loads-on-demand-image-3.png)

## Opening a ticket

Notes show at once with a placeholder where the spec will be, then the spec and recorded session arrive. Reopening it shows both with no placeholder: the network log for the whole journey holds one `GET /api/code/ALF-2/detail`. The last two stills are a failed read and the recovery after Try again.

![](code-loads-on-demand-image-4.png)

![](code-loads-on-demand-image-5.png)

![](code-loads-on-demand-image-6.png)

![](code-loads-on-demand-image-7.png)

![](code-loads-on-demand-image-8.png)

## Epic spec

"View spec" on an epic: placeholder, then the document.

![](code-loads-on-demand-image-9.png)

![](code-loads-on-demand-image-10.png)

## Phone

The spec row is a placeholder, then names the file, then opens the full-screen reader.

![](code-loads-on-demand-image-11.png)

![](code-loads-on-demand-image-12.png)

![](code-loads-on-demand-image-13.png)

## Board history

The first visit shows the open lanes with a placeholder Done lane, then the count and the latest three, then the rest after "Show more". After the one finished read, Show more, Show abandoned and a second visit made only the usual open-ticket refreshes (`GET /api/code`). The last two stills are a failed read and the recovery.

![](code-loads-on-demand-image-14.png)

![](code-loads-on-demand-image-15.png)

![](code-loads-on-demand-image-16.png)

![](code-loads-on-demand-image-17.png)

![](code-loads-on-demand-image-18.png)

## Backlog history

Ticking Done keeps the open rows and adds placeholders, then the finished rows in rank order, or a message with Try again.

![](code-loads-on-demand-image-19.png)

![](code-loads-on-demand-image-20.png)

![](code-loads-on-demand-image-21.png)

## Search

With "Show completed" ticked: loading, a finished ticket found by title and by ref, then a failed read and the recovery.

![](code-loads-on-demand-image-22.png)

![](code-loads-on-demand-image-23.png)

![](code-loads-on-demand-image-24.png)

![](code-loads-on-demand-image-25.png)

![](code-loads-on-demand-image-26.png)

## Specs and spikes

The document list and its read tab, for a document whose ticket is finished.

![](code-loads-on-demand-image-27.png)

![](code-loads-on-demand-image-28.png)

## Links

A hard load of `?story=` for a finished ticket opens it once history lands. An unknown ref opens nothing.

![](code-loads-on-demand-image-29.png)

![](code-loads-on-demand-image-30.png)

## Staying current

Before, then after the database changes behind the tab and the user moves within Code: ALF-3 has finished and sits in Done, ALF-4 is reopened, and ALF-8 was created elsewhere.

![](code-loads-on-demand-image-31.png)

![](code-loads-on-demand-image-32.png)

## Create in flight

The create reply is held while a navigation refresh returns the saved row: one card, still without a ref. When the reply lands it takes its ref, and there is still one.

![](code-loads-on-demand-image-33.png)

![](code-loads-on-demand-image-34.png)

## More than one page

1,200 finished tickets, more than the database returns in one read: the Done count is 1200.

![](code-loads-on-demand-image-35.png)
