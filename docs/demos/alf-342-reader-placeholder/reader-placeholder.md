---
branch: claude/jolly-hawking-o8z07v
---

# ALF-342: a link sent to the Reader is on the list at once

*2026-12-24T19:25:42.923Z*

## Sending further reading

Two links ticked in a post's Further reading, on a list holding one post. Before this change, Send to Reader left the list as it was until the Worker's next tick had fetched and filed each article.

![](reader-placeholder-image-1.png)

Right after Send to Reader: Instapaper has confirmed both saves and each link has its own row. No tick has run. A waiting row has no read time, and its Send to Instapaper is held until there is an article to send.

![](reader-placeholder-image-2.png)

The same list after a full page reload. The rows are in the database, not in the browser's memory.

![](reader-placeholder-image-3.png)

An article that has not arrived after an hour says so and says what to do. The FoldBench row's received time was set back for this shot.

![](reader-placeholder-image-4.png)

A waiting row can be archived, and it waits in the archive.

![](reader-placeholder-image-5.png)

## The Worker fills the same row

`fill-harness.mjs` bundles the real `runReaderTick` and gives it an in-memory Instapaper, PostgREST and model, because a cloud session can't reach instapaper.com. It starts from two waiting posts, one of them archived. The retry read leaves them alone (0 rows), each is updated rather than inserted a second time, the archived one is summarised and stays archived, and the received times don't move.

```bash
node docs/demos/alf-342-reader-placeholder/fill-harness.mjs
```

```output
before the tick
  post-on-list: pending, 0 words, on the list, received 15:01
  post-archived: pending, 0 words, archived, received 15:01
the tick (failures: 0)
  retry read → 0 rows
  Instapaper bookmarks/get_text #11
  UPDATE post-on-list (the article)
  Instapaper bookmarks/archive #11
  model call
  UPDATE post-on-list (the summary)
  Instapaper bookmarks/get_text #12
  UPDATE post-archived (the article)
  Instapaper bookmarks/archive #12
  model call
  UPDATE post-archived (the summary)
after the tick
  post-on-list: done, 5 words, on the list, received 15:01
  post-archived: done, 5 words, archived, received 15:01
```

## The new visual baseline

One Storybook baseline is added, for the waiting row. No existing baseline moved.

![](reader-placeholder-image-6.png)
