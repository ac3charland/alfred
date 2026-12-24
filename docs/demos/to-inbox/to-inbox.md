---
branch: claude/relaxed-maxwell-4pqu7c
---

# ALF-347 — the To Inbox folder: TODO highlights become Inbox items

*2026-12-24T19:09:03.658Z*

Highlight a passage in Instapaper, put `TODO` at the start of its note, and move the article to a folder named **To Inbox**. Within about five minutes each such highlight is an unclassified item in the Inbox; on the next pass the article moves to **Reference**. A highlight becomes an item once, ever.

Instapaper is a stand-in throughout: cloud sessions cannot reach it. The harness below fires the real Worker `scheduled` handler at a real throwaway Postgres carrying every committed migration; the Instapaper API, Telegram and the PostgREST HTTP layer are played in memory (see its header).

## One article, end to end

Four highlights: a TODO with words, a bare `TODO`, an ordinary note, and no note. Two become items: the first is titled by its note, the second by its passage. The article stays put on the pass that captures and moves on the next one, once every TODO is on record. The leg runs only on minutes ending in 2 or 7, on the existing every-minute notify trigger, so 12:01 and 12:03 make no Instapaper call.

Then one item is completed and the other deleted, a third TODO is added, and the article is moved back. Only the new one is captured; the deleted item stays deleted.

```bash
node docs/demos/to-inbox/to-inbox-harness.mjs journey
```

```output
— the article is moved into To Inbox
12:01
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  (1 subrequests)
12:02
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 2 TODOs captured, 0 moved
  (6 subrequests)
Items (2)
  • Email Sam about the habit study by Friday   [unclassified, active]
    notes
      “A cue you already obey beats a reminder you have to set.”
      
      From Instapaper: “Why Habits Stick” — example.com
      https://example.com/why-habits-stick
    source_url   https://example.com/why-habits-stick
    raw_capture  TODO email Sam about the habit study by Friday
  • Audit every recurring reminder you ignore, and delete it.   [unclassified, active]
    notes
      “Audit every recurring reminder you ignore, and delete it.”
      
      From Instapaper: “Why Habits Stick” — example.com
      https://example.com/why-habits-stick
    source_url   https://example.com/why-habits-stick
    raw_capture  TODO
Instapaper: “Why Habits Stick” is in To Inbox
12:03
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  (1 subrequests)
12:07
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 0 TODOs captured, 1 moved
  (6 subrequests)
Instapaper: “Why Habits Stick” is in Reference
Health: clean

— one item is completed, the other deleted; a TODO is added and the article moved back
12:12
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 1 TODO captured, 0 moved
  (6 subrequests)
12:17
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 0 TODOs captured, 1 moved
  (6 subrequests)
Items (2)
  • Try this with the piano   [unclassified, active]
  • Email Sam about the habit study by Friday   [task, completed]
Instapaper: “Why Habits Stick” is in Reference
```

## The items in the app

The two rows above, seeded into the live app on the mock backend. They are ordinary captures: unclassified, not enriched by the classifier. The notes field shows three lines at a time; the article link is on the fourth.

![](to-inbox-image-1.png)

## No TODO, nothing happens

`TO DO` is not `TODO`. Nothing is captured and the article is left where the owner put it, pass after pass, with no error.

```bash
node docs/demos/to-inbox/to-inbox-harness.mjs nothing
```

```output
12:02
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 0 TODOs captured, 0 moved
  (4 subrequests)
12:07
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 0 TODOs captured, 0 moved
  (4 subrequests)
Items (0)
Instapaper: “Why Habits Stick” is in To Inbox
Health: clean
```

## Awkward input

An emailed article has no web address, so the item has no link. The highlight carries markup, an emoji, a NUL (which Postgres refuses in text) and 10,000 characters: the NUL is dropped, the passage is cut at 2,000, and the markup stays plain text. A note with several lines gives the title from the first and keeps the rest.

```bash
node docs/demos/to-inbox/to-inbox-harness.mjs edges
```

```output
12:02
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 1 TODO captured, 0 moved
  (6 subrequests)
title       Buy it
source_url  (none)
notes       the blue one
            “<script>alert('hi')</script> 😀 long long long long long lo… (2000 characters quoted)
            From Instapaper: “An emailed article”
```

## Failures

Without **Reference** the items are still captured; only the move waits, and making the folder clears the error. Without **To Inbox**, on rejected credentials, or when Instapaper answers without its `highlights` array, nothing is captured or moved and the reason is recorded.

```bash
node docs/demos/to-inbox/to-inbox-harness.mjs failures
```

```output
— there is no Reference folder
12:02
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 2 TODOs captured, 0 moved
  (6 subrequests)
12:07
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 0 TODOs captured, 0 moved
  to inbox: there is no “Reference” folder in Instapaper
  (5 subrequests)
12:12
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 0 TODOs captured, 0 moved
  to inbox: there is no “Reference” folder in Instapaper
  (5 subrequests)
Items (2)
  • Email Sam about the habit study by Friday   [unclassified, active]
  • Audit every recurring reminder you ignore, and delete it.   [unclassified, active]
Instapaper: “Why Habits Stick” is in To Inbox
Health: erroring — there is no “Reference” folder in Instapaper

— the folder is made
12:17
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 0 TODOs captured, 1 moved
  (6 subrequests)
Instapaper: “Why Habits Stick” is in Reference
Health: clean

— there is no To Inbox folder
12:02
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 0 listed, 0 TODOs captured, 0 moved
  to inbox: there is no “To Inbox” folder in Instapaper
  (3 subrequests)
Health: erroring — there is no “To Inbox” folder in Instapaper

— Instapaper rejects the credentials
12:02
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 0 listed, 0 TODOs captured, 0 moved
  to inbox: folders/list: credentials
  (3 subrequests)
Items (0)
Health: erroring — Instapaper rejected alfred's credentials

— the listing has no highlights array
12:02
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 0 listed, 0 TODOs captured, 0 moved
  to inbox: bookmarks/list: unavailable (unexpected answer)
  (4 subrequests)
Items (0)
Health: erroring — Instapaper didn't answer
```

## Failures as the Reader header shows them (live app)

The existing Instapaper dot covers both folders. Red after a success, with the time since it last worked:

![](to-inbox-image-2.png)

Red before any success, with no time to give:

![](to-inbox-image-3.png)

Both folders failing: one dot, a line each.

![](to-inbox-image-4.png)

## Giving way to notifications

The leg shares its invocation with the notify tick, which keeps priority on the 50 subrequests the Free plan allows. It needs 14 left. A burst of 18 pings leaves 13, so it skips and runs five minutes later. A deployment without the four Instapaper secrets skips it and writes nothing.

```bash
node docs/demos/to-inbox/to-inbox-harness.mjs skipped
```

```output
— a burst of 18 pings leaves 13 of the 50 subrequests, one short
12:02
  notify: 18 claimed, 18 sent, 0 failed, 0 abandoned
  to inbox: skipped (budget)
  (37 subrequests)

— the next eligible minute is quiet
12:07
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: 1 listed, 2 TODOs captured, 0 moved
  (6 subrequests)

— without the Instapaper secrets
12:12
  notify: 0 claimed, 0 sent, 0 failed, 0 abandoned
  to inbox: skipped (unconfigured)
  (1 subrequests)
```
