---
branch: claude/gracious-feynman-mk6po0
---

# Deleting an Inbox item asks first

*2026-12-27T21:03:12.174Z*

Delete in a row's ⋯ menu is permanent and takes every subtask with it. Anything still in the Inbox now asks first. There is no spec for ALF-385; the rows below are the plan agreed in the session.

## Coverage

| Criterion | Shown by |
| --- | --- |
| Deleting an Inbox item opens a confirm naming it | [Confirm](#confirm) |
| Cancel or Escape keeps the item; focus starts on Cancel | [Confirm](#confirm) |
| The confirm says how many subtasks go with it (nested included) | [Subtasks](#subtasks) |
| A subtask under an Inbox item asks too | [Subtasks](#subtasks) |
| Confirming deletes it, with the same collapse as before | [Confirming](#confirming) |
| Folder and Completed views delete without asking | [Filed and completed rows](#filed-and-completed-rows) |
| Added · a long raw capture wraps and clamps inside the dialog | [Long title](#long-title) |

## Confirm

Delete on “Call the plumber”: the dialog names it, with focus on Cancel.

![](delete-confirm-image-1.png)

After Escape, both items are still there.

![](delete-confirm-image-2.png)

After the Cancel button, the item is still there.

![](delete-confirm-image-11.png)

## Subtasks

A parent with a child and a grandchild:

![](delete-confirm-image-3.png)

Deleting the child of that Inbox item (focus is on Cancel here too; the browser draws no focus ring after this mouse path):

![](delete-confirm-image-4.png)

## Confirming

![confirm, then the row collapses](delete-confirm-video-5.gif)

## Filed and completed rows

Picking Delete in a folder view removes the row with no dialog in between:

![a folder row deletes with no dialog](delete-confirm-video-12.gif)

The same folder view, before and after picking Delete (no dialog):

![](delete-confirm-image-6.png)

![](delete-confirm-image-7.png)

The Completed view, before and after picking Delete (no dialog):

![](delete-confirm-image-8.png)

![](delete-confirm-image-9.png)

## Long title

The dialog at a phone width, with an unbroken 300-character capture (Storybook):

![](delete-confirm-image-10.png)

The moved baseline, before | changed pixels | after: on a phone the dialog is now the shared bottom sheet, with a close button.

![](delete-confirm-image-14.png)
