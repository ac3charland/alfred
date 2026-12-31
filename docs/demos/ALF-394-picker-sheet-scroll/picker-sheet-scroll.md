---
branch: claude/funny-shannon-jbrnyb
---

# A finger can scroll the picker sheet's list again (ALF-394)

*2026-12-31T14:36:45.459Z*

The report (ALF-394): on a phone, the Epic bottom sheet in the Inbox doesn't scroll, so items are cut off. The cause was in the shared `PickerSheet`, so every picker with a list longer than the sheet had it. There is no spec; the rows below come from the bug report and the other places the same cause reached.

## Coverage

| Criterion | Shown by |
| --- | --- |
| The Epic sheet from ⋯ → Epic… scrolls to the last epic | [Before and after](#before-and-after) |
| The Epic sheet from the row chip scrolls | [Row chip](#row-chip) |
| The Epic sheet from Open details scrolls | [Open details](#open-details) |
| The other picker sheets (Project, Folder, Repeat, Priority, Due date) scroll | [Folder sheet](#folder-sheet), standing in for all five: they share `PickerSheet`, where the cause was |
| Holding the sheet's title or dimmed area still lifts no row | Not shown: nothing differs from before; pinned by `mobile-pickers.spec.ts` "holding the sheet’s title or the dimmed area starts no row drag" |

## Before and after

Phone viewport (390×844, touch). The white circle is the finger, drawn by the capture script. Both clips make the same two upward swipes.

**Before:** the list never moves, and everything below "Code dashboard" is unreachable.

![before: two swipes leave the Epic sheet where it was](picker-sheet-scroll-video-1.gif)

**After:** the list follows the finger to the last epic.

![after: two swipes reach the last epic](picker-sheet-scroll-video-2.gif)

## Row chip

Opened from the row's `ALF-1` chip, then swiped twice:

![Epic sheet from the row chip, scrolled to the last epic](picker-sheet-scroll-image-3.png)

## Open details

Opened from the Epic chip in Open details, then swiped twice. It matches the shot above because the sheet covers the open panel:

![Epic sheet from Open details, scrolled to the last epic](picker-sheet-scroll-image-4.png)

## Folder sheet

⋯ → Folder… with 20 folders, then swiped twice. The last folder is on screen:

![Folder sheet, scrolled to the last folder](picker-sheet-scroll-image-5.png)
