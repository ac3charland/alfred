---
branch: alf-382/replay-216-sonnet-medium
---

# ALF-216: drag an Inbox item into the folder it is labelled with

*2026-12-27T19:14:23.040Z*

The classifier only *labels* an Inbox row with a folder (folder_id, not yet dispatched). Dropping it onto that folder used to do nothing; it now files the item. Screenshots come from the running app on the Playwright mock backend.

The row is in the Inbox, labelled Work.

![Inbox row labelled Work](drag-to-labelled-folder-image-1.png)

Dragged over Work, its own label.

![Row dragged over the Work folder](drag-to-labelled-folder-image-2.png)

Dropped. The row has left the Inbox.

![Inbox after the drop](drag-to-labelled-folder-image-3.png)

It now lives in Work.

![Work folder holding the item](drag-to-labelled-folder-image-4.png)
