---
branch: alf-377/replay-216-sonnet-xhigh
---

# Drag an Inbox item onto the folder it is already labelled with (ALF-216)

*2026-12-24T21:03:49.379Z*

An Inbox row can carry a folder label before anyone has filed it: the classifier fills in `folder_id` and leaves `dispatched_at` null. Dragging such a row onto **that** folder did nothing, while every other folder worked.

Cause: the drop handler compared the target with `folder_id` (where the row *would* land) rather than the folder it *resides* in, so it read the drop as "already there".

Seed: one classifier-labelled Inbox task carrying the **Work** label, plus folders Work and Home. Driven through the Playwright mock backend.

**The gesture** (identical before and after): the row is held over Work, which lights up as a drop target.

![](labelled-folder-drop-image-1.png)

## Before the fix

**Released:** the row is still in the Inbox.

![](labelled-folder-drop-image-2.png)

Opening **Work** confirms nothing was filed.

![](labelled-folder-drop-image-3.png)

## After the fix

**Released:** the row leaves the Inbox.

![](labelled-folder-drop-image-4.png)

It is filed under **Work**.

![](labelled-folder-drop-image-5.png)
