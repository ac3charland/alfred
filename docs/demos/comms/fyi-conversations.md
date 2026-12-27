---
branch: alf-382/replay-307-sonnet-medium
---

# The FYI shelf shows conversations, not a row per message

*2026-12-27T19:36:04.679Z*

Before: the opened shelf on eleven seeded messages, every one its own row.

![](fyi-conversations-image-1.png)

After, same data: an email thread and an iMessage chat are one row each, saying who, how many, and the newest line. Flags inside roll up onto the row. Mom's texts from last night are more than six hours older than today's, so they stay their own row.

![](fyi-conversations-image-2.png)

Selecting a conversation opens it onto full shelf rows, newest first.

![](fyi-conversations-image-3.png)

A message inside opens as any shelf row does, tier picker included.

![](fyi-conversations-image-4.png)

Promoting that message to Today takes just it out: the conversation drops to three and stays open. (The Show more count of one is the shelf total waiting for the next re-read, as it does today when a shelf row is promoted.)

![](fyi-conversations-image-5.png)

A thread with two messages older than the first page of 50 is still counted whole on first load, and Show more then adds what lies below it.

![](fyi-conversations-image-6.png)

![](fyi-conversations-image-7.png)

The new Storybook baselines (new stories, so there are no before-and-after diffs; no existing baseline moved).

![](fyi-conversations-image-8.png)

![](fyi-conversations-image-9.png)

After Show more on that same shelf: the one older conversation is appended below and the button is gone.

![](fyi-conversations-image-10.png)

Pressing j twice walks onto a conversation header and then into its first message. A flag two messages carry is counted on the header.

![](fyi-conversations-image-11.png)

Esc deselects, which closes it.

![](fyi-conversations-image-12.png)

Promoting one of two messages leaves the other as a plain row.

![](fyi-conversations-image-13.png)
