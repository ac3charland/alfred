---
branch: claude/brave-edison-ks29e8
---

# Unread specs and spike findings in the Reader

*2026-12-27T07:11:22.051Z*

The Reader lists the specs and spike findings Claude Code sessions write, in every project: a spec from the moment its PR opens, findings once theirs merges. You read them full screen in alfred, mark them read, start the implementation, or send a spike's action items to the Inbox.

Spec: [ALF-379](../../specs/archive/ALF-379.html)

The screens are the live app over the E2E suite's in-memory backend, showing real documents from this repo with made-up dates and gists. Where a screen changes because of a webhook or a tick, the row was changed for it; the two **Worker** sections run the real Worker against a real Postgres. Its header says what is a stand-in.

## Coverage

| Criterion | Shown by |
| --- | --- |
| AC1 · a spike session turns on auto-merge, but only for a findings-only PR | [What a spike session is told](#what-a-spike-session-is-told) |
| AC2 · a waiting PR gets `main` merged in, runs CI and merges | The update: [The branch-update job](#the-branch-update-job). CI and the merge: Not shown until the deploy key exists; it takes a real run on GitHub |
| AC3 · turning auto-merge on updates a branch already behind | Not shown until the deploy key exists: it is a GitHub event. The same job runs, so the update itself is [The branch-update job](#the-branch-update-job) |
| AC4 · never pushes without auto-merge, to a fork, in conflict or up to date | [The branch-update job](#the-branch-update-job) |
| AC5 · without the key: says so, still flags, passes | [The branch-update job](#the-branch-update-job) |
| AC6 · a spec lists when its PR opens, findings only on merge | [Worker: a spec's PR](#worker-a-specs-pr), [Worker: findings](#worker-findings) |
| AC7 · merging swaps Review PR for Implement; read stays read | [Reading a spec under review](#reading-a-spec-under-review), [Worker: a spec's PR](#worker-a-specs-pr) |
| AC8 · new commits update the text, badge and read state; others don't | [Reading a spec under review](#reading-a-spec-under-review), [Worker: a spec's PR](#worker-a-specs-pr) |
| AC9 · closing unmerged takes it off, reopening brings it back | [Worker: a spec's PR](#worker-a-specs-pr) (`closed` rows are never sent to the browser) |
| AC10 · a repeated delivery changes nothing | [Worker: a spec's PR](#worker-a-specs-pr) |
| AC11 · corrected findings come back unread, badged, re-summarised | [Worker: findings](#worker-findings) |
| AC12 · GitHub down: the row lands, a later tick gets the text | [Worker: GitHub down, and a fork](#worker-github-down-and-a-fork) |
| AC13 · the backlog is listed unread, built specs aren't | [Worker: the backlog](#worker-the-backlog) |
| AC14 · a spike gets a gist and action items; a spec its own sentence, with no model call | The plumbing: [Worker: findings](#worker-findings), [Worker: GitHub down, and a fork](#worker-github-down-and-a-fork). A real model's answers: Not shown, no API key in this session |
| AC15 · pending, failed and refused read as drawn; Retry | [Summaries that aren't there](#summaries-that-arent-there) |
| AC16 · one document a tick, spare slots only, 20 calls a day, 45 requests | [Worker: limits](#worker-limits); the 45-request worst case is pinned in `scheduled.test.ts` |
| AC17 · two groups, newest first, no empty heading, count matches | [Reading a spec under review](#reading-a-spec-under-review), [Implementing a spec](#implementing-a-spec) |
| AC18 · Read opens it full screen and leaves it unread | [Reading a spec under review](#reading-a-spec-under-review) |
| AC19 · Mark read survives a reload; Mark unread | [Marking read](#marking-read) |
| AC20 · Review PR or Implement, never both | [Reading a spec under review](#reading-a-spec-under-review) |
| AC21 · Implement launches, moves the story, clears the spec; so does the board | [Implementing a spec](#implementing-a-spec) |
| AC22 · a closed implementation brings it back; abandoned is in neither tab | [Implementing a spec](#implementing-a-spec) |
| AC23 · ticked action items become Inbox items and read Sent | [Action items](#action-items) |
| AC24 · Add to Inbox notes the title, ref and link | [Inbox, ticket and session](#inbox-ticket-and-session) |
| AC25 · session link named by lane; the ref opens the ticket | [Inbox, ticket and session](#inbox-ticket-and-session) |
| AC26 · keys work on the selected row, with keycaps | [Reading a spec under review](#reading-a-spec-under-review) |
| AC27 · phone: no sideways scroll, buttons at the bottom | [On a phone](#on-a-phone) |
| AC28 · ⌘K finds it under Reader | [Inbox, ticket and session](#inbox-ticket-and-session) |
| AC29 · the text won't load | [Summaries that aren't there](#summaries-that-arent-there) |
| AC30 · the same action item sent twice makes one | [Worker: one item, sent twice](#worker-one-item-sent-twice) |
| AC31 · what a document hasn't got is absent | [Summaries that aren't there](#summaries-that-arent-there) |
| AC32 · Mark read fails to save | [Marking read](#marking-read) |
| AC33 · a session pushes during the update | [The branch-update job](#the-branch-update-job) (`race`) |
| AC34 · a fork's PR is never listed | [Worker: GitHub down, and a fork](#worker-github-down-and-a-fork) |
| AC35 · late events keep the later state and text | [Worker: a spec's PR](#worker-a-specs-pr) |
| Added · the selected row's ring is whole, in the reading list too | [The selection ring](#the-selection-ring) |

## Reading a spec under review

Two groups, newest first, and a count that matches. `j` selected the first row, which shows its keys. A spec in review has Review PR; a merged one has Implement.

![](specs-and-spikes-image-1.png)

`o` opens the text the PR has now, full screen.

![](specs-and-spikes-image-2.png)

Closed again, it is still unread. New commits then change the spec, and the row says Updated.

![](specs-and-spikes-image-3.png)

Read opens the new text.

![](specs-and-spikes-image-4.png)

The PR merges: In review goes, and Implement replaces Review PR.

![](specs-and-spikes-image-5.png)

## Marking read

Findings in the viewer, with Mark read.

![](specs-and-spikes-image-6.png)

Marked read there, then the page reloaded: it is in the Read tab, with Mark unread, and the count is one lower.

![](specs-and-spikes-image-7.png)

Mark unread there, and it is back in Unread with the count up again.

![](specs-and-spikes-image-8.png)

Mark read on a row collapses it.

![A row collapsing as it is marked read](specs-and-spikes-video-9.gif)

When the save fails, the row and the count come back with a message.

![](specs-and-spikes-image-10.png)

## Implementing a spec

Implement on ALF-184: the spec has left Unread, and the count dropped.

![](specs-and-spikes-image-11.png)

In the Read tab it names its story's state.

![](specs-and-spikes-image-12.png)

The viewer has Implement too.

![](specs-and-spikes-image-13.png)

Pressed there: the viewer closes and the spec leaves the list.

![](specs-and-spikes-image-14.png)

Either one opens this Claude Code tab (the address the app passed to the browser, cut short):

`https://claude.ai/code?repo=ac3charland%2Falfred&q=ALF-184%3A+Schedule+monthly+database+secondary+backups+to+Google+Drive%0A%0AYou+are+implementing+the+ticket+ALF-184.+Implement+the+merged+spec+committed+at+%60docs%2Fspecs%2FALF-184.html%60+in+this+repo+%E2%80%94+read+it+first%2C+then+build+it.…`

The implementation PR closes unmerged, which returns the story to Ready for Dev: the spec is unread again.

![](specs-and-spikes-image-15.png)

The story is abandoned: not in Unread…

![](specs-and-spikes-image-16.png)

…and not in Read.

![](specs-and-spikes-image-17.png)

Launched from the board instead, the story moves to In Development…

![](specs-and-spikes-image-18.png)

…and the spec has left the list the same way.

![](specs-and-spikes-image-19.png)

## Action items

A spike's action items, one ticked.

![](specs-and-spikes-image-20.png)

Sent: it says so and has no box to tick.

![](specs-and-spikes-image-21.png)

It is in the Inbox as a code item for the project, with its notes.

![](specs-and-spikes-image-22.png)

## Inbox, ticket and session

Add to Inbox on a row. The session link is named for the lane that wrote the document.

![](specs-and-spikes-image-23.png)

The item notes the document's title, ref and link.

![](specs-and-spikes-image-24.png)

The row's ref opens its ticket on the board.

![](specs-and-spikes-image-25.png)

⌘K finds the view.

![](specs-and-spikes-image-26.png)

## Summaries that aren't there

Pending, failed and refused. The first has no known session and the last no ticket: neither shows an empty link. None has action items, so none offers them.

![](specs-and-spikes-image-27.png)

Retry summary puts a failed one back to pending.

![](specs-and-spikes-image-28.png)

The text isn't stored yet. Mark read still works.

![](specs-and-spikes-image-29.png)

## On a phone

The verbs wrap.

![](specs-and-spikes-image-30.png)

The viewer's buttons sit at the bottom.

![](specs-and-spikes-image-31.png)

## The selection ring

The reading list's selected row before (top) and after (bottom). The box that collapses a row clipped the ring, so only its corners showed.

![](specs-and-spikes-image-32.png)

## What a spike session is told

```bash
grep -o 'Once the PR is open, turn on auto-merge.*tell me\.' frontend/lib/code/links.ts; grep -A8 'turn on auto-merge as soon' .claude/skills/spike/SKILL.md
```

```output
Once the PR is open, turn on auto-merge for it if the findings document is the only file it changes, so it merges when CI is green. If it changes anything else, leave auto-merge off and tell me.
- **One story per spike PR, and turn on auto-merge as soon as it's open**, with the repo's usual
  merge method, if the findings document is its only file. Otherwise leave it off and say why.
- **Correcting merged findings is a new `phase: spike` PR** that edits the same document.
- **Once the PR is open, follow the [`shepherd`](../shepherd/SKILL.md) skill.**
- **The `alfred` block is required** and enforced by the `alfred-frontmatter` check — a PR missing
  it, malforming it, or omitting `spec-path` fails CI. Fix the description if the check is red.
- **Follow-up work is a new story.** A merged spike lands the story at `done`; turning its
  recommendation into a ticket is the human's call, in the board.
- **Say so when it isn't a spike.** If the question is already answered in the repo, or the story
```

## The branch-update job

The real CLI over real git repos, with a stand-in for GitHub's PR list. `main` moves under six PRs. Each branch's commits are listed after the run, newest first.

```bash
node docs/demos/specs-and-spikes/updates.mjs
```

```output

main moved, and BRANCH_UPDATE_KEY is not set (exit 0)
  Branch updates are off: BRANCH_UPDATE_KEY is not set.
  #1: merges cleanly
  #2: merges cleanly
  #3: merges cleanly
  #4: conflicts in shared.txt
  #5: merges cleanly
  #6: merges cleanly
  waiting now: waiting: work
  no-auto-merge now: no-auto-merge: work
  clashing now: clashing: work
  race now: race: work
  up-to-date now: up-to-date: work

The same with the key (exit 0)
  #1: merges cleanly
  #1: merged main into waiting
  #2: merges cleanly
  #3: merges cleanly
  #4: conflicts in shared.txt
  #5: merges cleanly
  #5: left race alone, the update was refused: To …/origin.git
   ! [rejected]        <the merge commit> -> race (fetch first)
  #6: merges cleanly
  waiting now: Merge branch 'main' into waiting ← waiting: work
  no-auto-merge now: no-auto-merge: work
  clashing now: clashing: work
  race now: race: pushed meanwhile ← race: work
  up-to-date now: up-to-date: work
```

## Worker: a spec's PR

One spec from its PR opening to its merge, by signed webhooks.

```bash
node docs/demos/specs-and-spikes/worker.mjs review
```

```output

The spec PR opens
  ALF-1 spec: in_review, not marked read, updated badge off; story in_refinement
    text: Lists fit the phone. First draft.
    summary: none, gist: Lists fit the phone., 0 action items

A description edit, then you open the spec
  ALF-1 spec: in_review, not marked read, updated badge off; story in_refinement
    text: Lists fit the phone. First draft.
    summary: none, gist: Lists fit the phone., 0 action items

A push changes the spec
  ALF-1 spec: in_review, not marked read, updated badge on; story in_refinement
    text: Lists fit the phone. Second draft.
    summary: none, gist: Lists fit the phone., 0 action items

You mark it read, and a push leaves the spec alone
  ALF-1 spec: in_review, marked read, updated badge off; story in_refinement
    text: Lists fit the phone. Second draft.
    summary: none, gist: Lists fit the phone., 0 action items

Still marked read, a push changes the spec: unread again
  ALF-1 spec: in_review, not marked read, updated badge on; story in_refinement
    text: Lists fit the phone. Fourth draft.
    summary: none, gist: Lists fit the phone., 0 action items

The push before it arrives late: ignored
  ALF-1 spec: in_review, not marked read, updated badge on; story in_refinement
    text: Lists fit the phone. Fourth draft.
    summary: none, gist: Lists fit the phone., 0 action items

The PR closes unmerged
  ALF-1 spec: closed, marked read, updated badge off; story needs_refinement
    text: (none stored; needs_fetch=false)
    summary: none, gist: Lists fit the phone., 0 action items

…and reopens
  ALF-1 spec: in_review, marked read, updated badge off; story needs_refinement
    text: Lists fit the phone. Fourth draft.
    summary: none, gist: Lists fit the phone., 0 action items

The PR merges: still marked read
  ALF-1 spec: merged, marked read, updated badge off; story ready_for_dev
    text: Lists fit the phone. Fourth draft.
    summary: none, gist: Lists fit the phone., 0 action items

The merge is delivered again, then an old push arrives late
  ALF-1 spec: merged, marked read, updated badge off; story ready_for_dev
    text: Lists fit the phone. Fourth draft.
    summary: none, gist: Lists fit the phone., 0 action items
```

## Worker: findings

A spike's findings, the ticks that summarise them, and a correction.

```bash
node docs/demos/specs-and-spikes/worker.mjs findings
```

```output

The spike PR opens
  (no row)

…and merges
  ALF-2 spike: merged, not marked read, updated badge off; story done
    text: Consolidate the cron triggers First findings.
    summary: pending, gist: (none), 0 action items

The next Reader tick
  documents: {"doc":"ALF-2","fetched":false,"outcome":"summarized","failures":[]}
  model calls 1, requests in all 13

After it
  ALF-2 spike: merged, not marked read, updated badge off; story done
    text: Consolidate the cron triggers First findings.
    summary: done, gist: One every-minute trigger can replace all five, as a thin dispatcher., 2 action items

You mark it read, then a corrected version merges
  ALF-2 spike: merged, not marked read, updated badge on; story done
    text: Consolidate the cron triggers Corrected findings.
    summary: pending, gist: One every-minute trigger can replace all five, as a thin dispatcher., 2 action items

The next tick
  documents: {"doc":"ALF-2","fetched":false,"outcome":"summarized","failures":[]}
  model calls 1, requests in all 13

After it
  ALF-2 spike: merged, not marked read, updated badge on; story done
    text: Consolidate the cron triggers Corrected findings.
    summary: done, gist: One every-minute trigger can replace all five, as a thin dispatcher., 2 action items
```

## Worker: GitHub down, and a fork

GitHub fails when it matters, then a stranger's PR carries a valid block.

```bash
node docs/demos/specs-and-spikes/worker.mjs outage
```

```output

GitHub returns 503 for the file while the spec PR opens and merges.

The row lands with no text
  ALF-1 spec: merged, not marked read, updated badge off; story ready_for_dev
    text: (none stored; needs_fetch=true)
    summary: none, gist: (none), 0 action items

GitHub is back, and the next tick runs
  documents: {"doc":"ALF-1","fetched":true,"outcome":"stored","failures":[]}
  model calls 0, requests in all 13

After it: a spec, so no model call
  ALF-1 spec: merged, not marked read, updated badge off; story ready_for_dev
    text: Lists fit the phone. The approved text.
    summary: none, gist: Lists fit the phone., 0 action items

A fork's PR with a valid alfred block merges: 0 rows for ALF-2
```

## Worker: limits

The newsletters come first, and the day's ceiling holds.

```bash
node docs/demos/specs-and-spikes/worker.mjs limits
```

```output

A full queue of newsletters
  documents: {"skipped":"no free slot"}
  model calls 8, requests in all 24

Twenty documents already summarised today
  documents: {"skipped":"capped"}
  model calls 0, requests in all 11

…but yesterday
  documents: {"doc":"ALF-2","fetched":false,"outcome":"summarized","failures":[]}
  model calls 1, requests in all 13
```

## Worker: the backlog

The migration run over stories that were already there.

```bash
node docs/demos/specs-and-spikes/worker.mjs seed
```

```output
Stories before it:
  ALF-1 Spec, ready to build: ready_for_dev, docs/specs/ALF-1.html
  ALF-2 Spike: finished: done, docs/spikes/ALF-2.html
  ALF-3 Spec, already built: done, docs/specs/ALF-3.html
  ALF-4 Spec, being built: in_development, docs/specs/ALF-4.html
  ALF-5 No spec yet: needs_refinement, no document
  HBR-1 Spike: finished elsewhere: done, docs/spikes/HBR-1.html

Listed when the migration runs:
  alfred: spec ALF-1 (ready_for_dev), unread
  alfred: spike ALF-2 (done), unread
  alfred: spike Building a local iMessage triage firewall on macOS, unread
  alfred: spike Composable shared skills across repos, unread
  alfred: spike Home Screen badge and push for Comms, unread
  alfred: spike LLM wiki: architecture and location, unread
  alfred: spike Outbound notifications via Telegram, unread
  alfred: spike Scheduled cloud backups of the Supabase database, unread
  harbor: spike HBR-1 (done), unread

After 9 ticks, one document each:
  1 spec: summary none, dated true, text stored true
  8 spike: summary done, dated true, text stored true
```

## Worker: one item, sent twice

Two connections send the same action item at the same moment, then one resends it.

```bash
node docs/demos/specs-and-spikes/worker.mjs send
```

```output

A tick summarises the findings
  documents: {"doc":"ALF-2","fetched":false,"outcome":"summarized","failures":[]}
  model calls 1, requests in all 13

One action item, sent from two connections at once and then resent: 1 Inbox item
  {
    "title": "Spike: can a Worker call itself?",
    "item_type": "code",
    "source_url": "https://github.com/ac3charland/alfred/blob/main/docs/spikes/ALF-2.html",
    "notes": "Probe a self service binding.\n\nFrom the findings: “Consolidate the cron triggers” — ALF-2"
  }
```
