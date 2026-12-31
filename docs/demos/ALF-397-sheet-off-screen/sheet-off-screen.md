---
branch: claude/loving-pascal-lj7qj7
---

# Bottom sheets stay on screen when the browser misreports what is visible

*2026-12-31T21:50:57.639Z*

On an iPhone's in-app browser, picking an epic dimmed the page and showed no sheet (ALF-397). The
sheet was open, but placed above the screen: its position came from the browser's reading of the
visible height, even with no keyboard up. It now rests on the bottom edge unless its owner is typing.

The rows come from the bug report, plus the other surfaces the same cause reached. These captures
are Chromium at iPhone size with the reported visible height forced to 0, which reproduces the
reporter's screenshot. The phone's actual reading was not observed.

## Coverage

| Criterion | Shown by |
| --- | --- |
| "bottom sheets for epic selection no longer render" | [Epic sheet](#epic-sheet) |
| Same cause · every other picker sheet on a task row | [Folder sheet](#folder-sheet), standing for Project, Priority, Repeat and Due date, which share it |
| Same cause · form and confirmation dialogs on a phone | [Delete dialog](#delete-dialog) |
| Same cause · the full-screen story sheet | [Story sheet](#story-sheet) |
| Same cause · the habit day sheet | [Typing in a sheet](#typing-in-a-sheet), at rest |
| The keyboard still lifts a sheet, and a button in it takes one tap | [Typing in a sheet](#typing-in-a-sheet) |

## Epic sheet

⋯ → Epic… before the fix: the page dims, and the open sheet is nowhere on it.

![Before: dimmed inbox with no sheet visible](sheet-off-screen-image-1.png)

After: the sheet is on the bottom edge.

![After: Epic sheet on the bottom edge, listing the epics](sheet-off-screen-image-2.png)

## Folder sheet

⋯ → Folder… before the fix.

![Before: dimmed inbox with no Folder sheet visible](sheet-off-screen-image-3.png)

After.

![After: Folder sheet on the bottom edge](sheet-off-screen-image-4.png)

## Delete dialog

⋯ → Delete before the fix: the confirmation cannot be seen or answered.

![Before: dimmed inbox with no confirmation visible](sheet-off-screen-image-5.png)

After.

![After: Delete confirmation on the bottom edge with Cancel and Delete](sheet-off-screen-image-6.png)

## Story sheet

A story opened on the Code board before the fix: the sheet collapses to a strip and its action bar covers the title.

![Before: story sheet collapsed to a strip at the top](sheet-off-screen-image-7.png)

After: it fills the screen, with the action bar at the bottom.

![After: story sheet filling the screen](sheet-off-screen-image-8.png)

## Typing in a sheet

Here the browser reports honestly, and a stub stands in for the iOS keyboard: 470px of the 844px screen stays visible while a field has focus. The keyboard itself is not drawn. The habit day sheet, at rest.

![Habit day sheet at rest on the bottom edge](sheet-off-screen-image-9.png)

Typing a count: the sheet lifts clear of where the keyboard would be.

![Habit day sheet lifted above the keyboard area while the count field has focus](sheet-off-screen-image-10.png)

One tap on Done, with the keyboard still up: the count is saved and the sheet closes.

![Habits page with the sheet closed and today marked met](sheet-off-screen-image-11.png)
