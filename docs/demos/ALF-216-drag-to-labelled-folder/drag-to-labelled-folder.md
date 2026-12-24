---
branch: alf-377/replay-216-opus-medium
---

# ALF-216: drag an Inbox task onto the folder the classifier assigned it

*2026-12-24T21:24:55.533Z*

**Bug.** When the classifier labels an Inbox item with a folder it writes `folder_id` but leaves `dispatched_at` null: the item still lives in the Inbox (`lib/tasks/residency.ts`). The drop handler handed `dragged.folder_id` to `resolveFolderDrop` as the item's *current location*, so dropping it on its labelled folder read as "already there" and nothing happened, while every other folder worked.

**Fix.** `resolveFolderDrop` takes the dragged item and compares the target with `residentFolderId(item)`, the folder it actually lives in. The labelled folder now files it like any other.

The shots below are the real app in the Playwright mock harness. **Before:** the Inbox, where *Book the dentist* carries the classifier's **Work** label but has not been filed.

![](drag-to-labelled-folder-image-1.png)

**Action:** drag it onto **Work**, the folder it is already labelled with. The Work drop zone lights up (teal outline) under the drag ghost.

![](drag-to-labelled-folder-image-2.png)

**After:** the drop files it. It leaves the Inbox at once (the count goes from 2 to 1). Before the fix the row stayed where it was, which the new E2E test in `e2e/drag-to-folder.spec.ts` confirmed by failing against the old code.

![](drag-to-labelled-folder-image-3.png)

…and it now lives in **Work**, with its Inbox-only label chip gone.

![](drag-to-labelled-folder-image-4.png)
