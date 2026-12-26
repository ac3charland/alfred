---
branch: claude/jolly-hawking-o8z07v
---

# ALF-342: a link sent to the Reader is on the list at once

*2026-12-24T20:03:01.667Z*

Sending a further-reading link to the Reader puts its article on the list as soon as Instapaper confirms the save. Before this change the list stayed as it was until the Worker's next tick had fetched and filed each article.

The rows below come from the plan agreed with the owner; there is no spec.

## Coverage

| Criterion | Shown by |
| --- | --- |
| "Placeholder is a real database row" | [Reloading](#reloading) |
| "The Worker fills that same row" | [The Worker's tick](#the-workers-tick) |
| "It appears when the save confirms" | [Sending](#sending) |
| "Archived before the Worker fetched it: summarise, keep archived" | [Archiving a waiting row](#archiving-a-waiting-row), [The Worker's tick](#the-workers-tick), [When Instapaper's archive fails](#when-instapapers-archive-fails) |
| Added · a waiting row says it is being fetched, and holds Send to Instapaper | [Sending](#sending), [The new visual baseline](#the-new-visual-baseline) |
| Added · an article that is over an hour late says what to do | [A late article](#a-late-article) |
| Added · the daily-ceiling banner counts waiting articles | [On a capped day](#on-a-capped-day) |

## Sending

Two links ticked in a post's Further reading, on a list holding one post.

![](reader-placeholder-image-1.png)

Right after Send to Reader: Instapaper has confirmed both saves and each link has its own row. No tick has run. A waiting row has no read time, and its Send to Instapaper is held until there is an article to send.

![](reader-placeholder-image-2.png)

## Reloading

The same list after a full page reload. The rows are in the database, not in the browser's memory.

![](reader-placeholder-image-3.png)

## A late article

An article that has not arrived after an hour says so and says what to do. The FoldBench row's created time was set back for this shot.

![](reader-placeholder-image-4.png)

## Archiving a waiting row

It leaves the list and waits in the archive.

![](reader-placeholder-image-5.png)

## On a capped day

The Worker leaves To Reader alone once the day's summaries are spent, so the banner counts the waiting article among tomorrow's.

![](reader-placeholder-image-6.png)

## The Worker's tick

`fill-harness.mjs` bundles the real `runReaderTick` and gives it an in-memory Instapaper, PostgREST and model, because a cloud session can't reach instapaper.com. It starts from two waiting posts, one of them archived. The retry read leaves them alone (0 rows), each is updated rather than inserted a second time, the archived one is summarised and stays archived, and the received times don't move.

```bash
node docs/demos/alf-342-reader-placeholder/fill-harness.mjs
```

```output
before the tick
  post-on-list: pending, 0 words, on the list, received 15:01
  post-archived: pending, 0 words, archived, received 15:01
the tick
  retry read → 0 rows
  Instapaper bookmarks/get_text #11
  UPDATE post-on-list (the article)
  Instapaper bookmarks/archive #11
  model call (essay or roundup?)
  model call (the summary)
  UPDATE post-on-list (the summary)
  Instapaper bookmarks/get_text #12
  Instapaper bookmarks/archive #12
  UPDATE post-archived (the article)
  model call (essay or roundup?)
  model call (the summary)
  UPDATE post-archived (the summary)
after the tick
  post-on-list: done, 5 words, on the list, received 15:01
  post-archived: done, 5 words, archived, received 15:01
```

## When Instapaper's archive fails

The same posts, with one 503 when the archived post's bookmark is taken out of To Reader. The first tick writes nothing onto that post, so the second still sees it waiting, fills it and leaves it archived.

```bash
node docs/demos/alf-342-reader-placeholder/fill-harness.mjs archive-fails
```

```output
before the tick
  post-on-list: pending, 0 words, on the list, received 15:01
  post-archived: pending, 0 words, archived, received 15:01
first tick
  retry read → 0 rows
  Instapaper bookmarks/get_text #11
  UPDATE post-on-list (the article)
  Instapaper bookmarks/archive #11
  model call (essay or roundup?)
  model call (the summary)
  UPDATE post-on-list (the summary)
  Instapaper bookmarks/get_text #12
  Instapaper bookmarks/archive #12
    → 503
after the first tick
  post-on-list: done, 5 words, on the list, received 15:01
  post-archived: pending, 0 words, archived, received 15:01
second tick
  retry read → 0 rows
  Instapaper bookmarks/get_text #12
  Instapaper bookmarks/archive #12
  UPDATE post-archived (the article)
  model call (essay or roundup?)
  model call (the summary)
  UPDATE post-archived (the summary)
after the second tick
  post-on-list: done, 5 words, on the list, received 15:01
  post-archived: done, 5 words, archived, received 15:01
```

## The new visual baseline

One Storybook baseline is added, for the waiting row. No existing baseline moved.

![](reader-placeholder-image-7.png)
