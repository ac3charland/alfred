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
| AC1 · no page load, refresh or write reply carries spec text | [Network log](#network-log) and [Page weight](#page-weight) |
| AC2 · a page load carries no finished ticket | [Network log](#network-log) (the one finished title in the load is the Reader document's own ticket) |
| AC3 · Dashboard, Needs human action and default Backlog are complete at once | [Open queues](#open-queues) |
| AC4 · notes at once, spec placeholder until the spec lands; same for an epic spec | [Opening a ticket](#opening-a-ticket) and [Epic spec](#epic-spec) |
| AC5 · the phone spec row fills in, then opens the reader | [Phone](#phone) |
| AC6 · reopening a ticket makes no request | [Opening a ticket](#opening-a-ticket) and [Network log](#network-log) |
| AC7 · recorded sessions appear with the spec, and live | [Opening a ticket](#opening-a-ticket) and [Live updates](#live-updates) |
| AC8 · first board visit: open lanes at once, then Done; later controls need no request | [Board history](#board-history) and [Network log](#network-log) |
| AC9 · ticking Done on Backlog keeps open rows while history loads; with a project picked, only its history | [Backlog history](#backlog-history) |
| AC10 · search finds a finished ticket and never says "No matches" while loading | [Search](#search) |
| AC11 · each failed load says so, and Try again recovers | [Board history](#board-history), [Backlog history](#backlog-history), [Search](#search), [Opening a ticket](#opening-a-ticket), [Links](#links) |
| AC12 · a ticket reopened or created elsewhere appears on the next move | [Staying current](#staying-current) |
| AC13 · Specs & spikes lists, unread count, badges and links work with no finished ticket held | [Specs and spikes](#specs-and-spikes) and [Network log](#network-log) (the link address) |
| AC14 · a link to a finished ticket opens it; an unknown ref is ignored | [Links](#links) |
| AC15 · a ticket finished elsewhere moves to Done on the next navigation | [Staying current](#staying-current) |
| AC16 · a refresh during a create shows one card | [Create in flight](#create-in-flight) |
| AC17 · a new spec version keeps the old text until it arrives | [Live updates](#live-updates) |
| AC18 · more finished tickets than one database page all load | [More than one page](#more-than-one-page) |

## Network log

`evidence.mjs`, beside this doc, builds the app, boots it against the mock database with invented rows and drives it in a browser. Under each step are the `/api/code`, `/api/epics` and `/api/reader` requests the browser made, followed by the replies to reads and writes sent from the signed-in page.

```bash
node docs/demos/ALF-398/evidence.mjs journeys
```

```output
hard load of /code/backlog
    GET /api/code
    open ticket titles in the response bodies: 2 of 2
    finished ticket titles in the response bodies: 1 of 5 (ALF-4, which has a Reader document)
    spec text in the response bodies: no
first board visit
    GET /api/code
    GET /api/code?scope=finished&project=11111111-1111-4111-8111-111111111111
Show more
    (no request)
Show abandoned
    (no request)
to the Backlog
    GET /api/code
second board visit
    GET /api/code
open ALF-2
    GET /api/code/ALF-2/detail
close it
    (no request)
reopen ALF-2
    (no request)
GET /api/code -> 200, 2 rows (ALF-2 ALF-3)
    keys: item_id,item_created_at,title,notes,source_url,created_by_agent,source_session_id,project_id,project_key,project_name,repo_owner,repo_name,epic_id,epic_name,epic_ref,epic_spec_path,epic_archived_at,ref,ref_number,factory_state,lane,priority,requires_refinement,blocked_from,blocked_reason,spec_path,spec_sha,refinement_pr_url,implementation_pr_url,code_created_at,code_updated_at
    spec_markdown or spec text in the reply: no
GET /api/code?scope=finished&project=11111111-1111-4111-8111-111111111111 -> 200, 5 rows (ALF-4 ALF-5 ALF-6 ALF-7 ALF-8)
    keys: item_id,item_created_at,title,notes,source_url,created_by_agent,source_session_id,project_id,project_key,project_name,repo_owner,repo_name,epic_id,epic_name,epic_ref,epic_spec_path,epic_archived_at,ref,ref_number,factory_state,lane,priority,requires_refinement,blocked_from,blocked_reason,spec_path,spec_sha,refinement_pr_url,implementation_pr_url,code_created_at,code_updated_at
    spec_markdown or spec text in the reply: no
PATCH /api/code/ALF-2 -> 200
    keys: item_id,project_id,epic_id,ref,ref_number,factory_state,lane,priority,priority_rev,requires_refinement,blocked_from,blocked_reason,spec_path,spec_sha,refinement_pr_url,implementation_pr_url,created_at,updated_at,done_at
    spec_markdown or spec text in the reply: no
PATCH /api/epics/22222222-2222-4222-8222-222222222222 -> 200
    keys: id,project_id,name,notes,ref,ref_number,archived_at,created_at,refinement_pr_url,spec_path,spec_sha
    spec_markdown or spec text in the reply: no
POST /api/code -> 201
    keys: item_id,project_id,epic_id,ref,ref_number,factory_state,lane,priority,priority_rev,requires_refinement,blocked_from,blocked_reason,spec_path,spec_sha,refinement_pr_url,implementation_pr_url,created_at,updated_at,done_at
    spec_markdown or spec text in the reply: no
Open on GitHub, for the spec of a finished ticket: https://github.com/ac3charland/alfred/blob/main/docs/specs/archive/ALF-4.html
```

## Page weight

The same script loads the Backlog with 320 invented tickets, 20 of them open, each with a 50 KB spec, and sums every HTML, JSON and server-component response body. First this branch:

```bash
node docs/demos/ALF-398/evidence.mjs weight
```

```output
320 invented tickets (20 open), 50 KB of spec each; hard load of /code/backlog
HTML, JSON and server-component bodies: 0.2 MB
spec text in them: no
```

Then `main`. This is the saved output of the same script, run once with its second argument pointing at a checkout of the merge base:

```bash
cat docs/demos/ALF-398/weight-main.txt
```

```output
320 invented tickets (20 open), 50 KB of spec each; hard load of /code/backlog
HTML, JSON and server-component bodies: 15.5 MB
spec text in them: yes
```

## Open queues

Dashboard, Needs human action and the default Backlog, each complete with no placeholder.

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

## Live updates

Pushed over a stand-in for the Realtime socket. First, a new spec version arrives while the ticket is open and the read of its text is held: the old text stays up with no placeholder, then the new text replaces it.

![](code-loads-on-demand-image-37.png)

![](code-loads-on-demand-image-38.png)

Second, a session is recorded while the ticket is open: before, then after, with its link.

![](code-loads-on-demand-image-39.png)

![](code-loads-on-demand-image-40.png)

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

The first visit shows the open lanes with a placeholder Done lane, then the count and the latest three, then the rest after "Show more". The last two stills are a failed read, with "Not loaded" in the Done lane, and the recovery.

![](code-loads-on-demand-image-14.png)

![](code-loads-on-demand-image-15.png)

![](code-loads-on-demand-image-16.png)

![](code-loads-on-demand-image-17.png)

![](code-loads-on-demand-image-18.png)

With the history read once: Show abandoned, Show archived, and a second visit after going to the Backlog and back. The [network log](#network-log) shows which of these make a request.

![](code-loads-on-demand-image-41.png)

![](code-loads-on-demand-image-42.png)

![](code-loads-on-demand-image-43.png)

## Backlog history

Ticking Done keeps the open rows and adds placeholders, then the finished rows in rank order, or a message with Try again.

![](code-loads-on-demand-image-19.png)

![](code-loads-on-demand-image-20.png)

![](code-loads-on-demand-image-21.png)

With the Relay project picked, ticking Done requested only that project's history (the capture asserted the request's `project` parameter) and lists its finished ticket.

![](code-loads-on-demand-image-46.png)

## Search

With "Show completed" ticked: loading, a finished ticket found by title and by ref, then a failed read and the recovery.

![](code-loads-on-demand-image-22.png)

![](code-loads-on-demand-image-23.png)

![](code-loads-on-demand-image-24.png)

![](code-loads-on-demand-image-25.png)

![](code-loads-on-demand-image-26.png)

## Specs and spikes

The unread count in the sidebar, an in-review spec with its GitHub link ("Review PR") and a spike on a finished ticket with its session link. Then the read tab, with a finished ticket's spec and its session link. Last, the same spec when its text fails to load, with "Open on GitHub"; the address is in the [network log](#network-log).

![](code-loads-on-demand-image-27.png)

![](code-loads-on-demand-image-28.png)

![](code-loads-on-demand-image-36.png)

## Links

A hard load of `?story=` for a finished ticket opens it once history lands. An unknown ref opens nothing, shown with the history landed in the Done lane.

![](code-loads-on-demand-image-29.png)

![](code-loads-on-demand-image-30.png)

When the history read fails on a finished-ticket link, Try again reads it and opens the ticket.

![](code-loads-on-demand-image-44.png)

![](code-loads-on-demand-image-45.png)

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
