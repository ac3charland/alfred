---
branch: claude/ecstatic-goldberg-wkb5eu
---

# ALF-346 — Send an article to the Reader from the Inbox

*2026-12-24T18:58:42.001Z*

Paste a link into the Inbox, dispatch it, and it is saved to the Instapaper folder “To Reader”, which the Reader already empties into the reading list and summarises. The screenshots are the running app against the E2E suite’s in-memory backend, with Instapaper stood in for by the same mock.

**1. A captured link is an Article at once.** The top row was pasted in: it wears the open book, is ready to dispatch (green dot), and carries no “not yet classified” mark, since the classifier never judges an article. The second is an Article with no link in it, so it has no dot. The third has words around its link, so its type is left to the classifier or to you.

![](article-inbox-image-1.png)

**2. Any row can be made one by hand.** Classify as… gains Article wherever Instapaper is connected.

![](article-inbox-image-2.png)

**3. The bulk bar says what an unready article is missing** — here, a link. (Two different links in one item blocks it too, because dispatch deletes the item and one of them would be lost.)

![](article-inbox-image-3.png)

**4. Dispatch sends the ready two.** They leave the Inbox, the unready one stays selected, and the toast links to the Reader.

![](article-inbox-image-4.png)

**5. A refusal loses nothing.** Instapaper has no “To Reader” folder here, so the item is still in the Inbox and the toast says why.

![](article-inbox-image-5.png)

**6. The two routes.** `POST /api/items` gives a bare link its type, so the iOS Shortcut gets it too. `POST /api/reader/articles` saves first and deletes only what Instapaper confirmed; words around the link and the notes travel as the bookmark’s note. The block boots the real app against the mock.

```bash
docs/demos/alf-346-article-inbox/with-app.sh
```

```output
POST /api/items — the type each capture is given
  just a link              → 201 article
  words and a link         → 201 unclassified
  just a link, type given  → 201 task

POST /api/reader/articles — dispatch

a link, and a link with words and notes
  → 200 {"sent":["11111111-1111-4111-8111-111111111111","22222222-2222-4222-8222-222222222222"],"unsent":[]}
  Instapaper got /api/1.1/folders/list {}
  Instapaper got /api/1/bookmarks/add {"url":"https://example.org/why-ferries-are-late","folder_id":"7700001"}
  Instapaper got /api/1/bookmarks/add {"url":"https://example.org/harbours","folder_id":"7700001","description":"The harbour piece\n\nMentioned at dinner."}
  left in the Inbox: 0

Instapaper refuses
  → 200 {"sent":[],"unsent":[{"id":"11111111-1111-4111-8111-111111111111","reason":"the publication has opted out of Instapaper"}]}
  Instapaper got /api/1.1/folders/list {}
  Instapaper got /api/1/bookmarks/add {"url":"https://example.org/why-ferries-are-late","folder_id":"7700001"}
  left in the Inbox: 1

no “To Reader” folder
  → 200 {"sent":[],"unsent":[{"id":"11111111-1111-4111-8111-111111111111","reason":"there is no “To Reader” folder in Instapaper"}]}
  Instapaper got /api/1.1/folders/list {}
  left in the Inbox: 1

one of the two holds two links: nothing is sent at all
  → 409 {"error":"Item 22222222-2222-4222-8222-222222222222 has more than one link"}
  left in the Inbox: 2
```

**7. The classifier.** It may answer Article only when the capture itself holds a link, and the sweep skips rows that are already articles. This runs the Worker’s own modules with the network replaced by a recorder.

```bash
node docs/demos/alf-346-article-inbox/classifier.mjs
```

```output
types the model may answer:
  Read this <link>               task, code, knowledge, research, article
  Book the dentist               task, code, knowledge, research
  Reply to this, link in source  task, code, knowledge, research

rows the sweep reads:
  parent_id=is.null
  dispatched_at=is.null
  classified_at=is.null
  classify_attempts=lt.5
  item_type=neq.article
  order=created_at.asc
  limit=25
```
