---
branch: alf-377/replay-216-opus-medium
---

# ALF-216: drag an Inbox task onto the folder the classifier assigned it

*2026-12-24T21:03:38.796Z*

**Bug.** When the classifier labels an Inbox item with a folder, it sets `folder_id` but leaves `dispatched_at` null — the item still lives in the Inbox (see `lib/tasks/residency.ts`). The drop handler passed `dragged.folder_id` to `resolveFolderDrop` as the task's *current location*, so dropping it on its labelled folder read as "already there" and did nothing; every other folder worked.

**Fix.** `resolveFolderDrop` now takes the dragged item and compares the target against `residentFolderId(item)` — where it actually lives — so the labelled folder files it like any other. The script below runs the real `frontend/lib/dnd/drag-to-folder.ts` for each case (before the fix, the first row was `no-op`, and the third row was a spurious move to the Inbox).

```bash
node --no-warnings --import ./docs/demos/ALF-216-drag-to-labelled-folder/alias-hook.mjs docs/demos/ALF-216-drag-to-labelled-folder/drop-demo.mjs
```

```output
Inbox task labelled Work  → drop on Work   ⇒  moveTask(→ work-folder)
Inbox task labelled Work  → drop on Other  ⇒  moveTask(→ other-folder)
Inbox task labelled Work  → drop on Inbox  ⇒  no-op
Task filed in Work        → drop on Work   ⇒  no-op
```
