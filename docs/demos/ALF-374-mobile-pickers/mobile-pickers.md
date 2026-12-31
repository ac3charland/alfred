---
branch: claude/nifty-brahmagupta-acm0kw
---

# Secondary pickers off a task open as a bottom sheet on touch

*2026-12-30T23:40:44.801Z*

On a phone or any touch-first screen, the lists behind a task's ⋯ submenus and value chips now rise as a bottom sheet that fits the screen, scrolls, and has thumb-sized rows. A mouse keeps the menus and popovers it had.

Spec: [ALF-374](../../specs/archive/ALF-374.html)

## Coverage

| Criterion | Shown by |
| --- | --- |
| AC1 · ⋯ → Epic… closes the menu and opens an Epic sheet inside the viewport | [Epic from the menu](#epic-from-the-menu) |
| AC2 · the last epic scrolls into view and is tappable; the row shows its ref | [Epic from the menu](#epic-from-the-menu) |
| AC3 · the Epic chip, on the row and in Open details, opens the same sheet | [Epic chips and focus](#epic-chips-and-focus) |
| AC4 · every list opens as a sheet with its title, tick, dividers and glyphs | [Every list](#every-list), [Epic from the menu](#epic-from-the-menu) |
| AC5 · option rows are at least 44px and × is 44×44 | [Target sizes and long names](#target-sizes-and-long-names) |
| AC6 · ×, the dimmed area and Escape close and write nothing | [Closing without picking](#closing-without-picking) |
| AC7 · Custom… shows the calendar in the same sheet; a day closes, a time stays | [Calendar](#calendar) |
| AC8 · a coarse pointer at tablet width gets the sheet; a mouse keeps today's menus; no baseline changes | [Tablet and desktop](#tablet-and-desktop). The unchanged baselines are not shown: nothing differs, pinned by the Storybook image gate |
| AC9 · in a short desktop window the Epic submenu stays inside and its end is reachable | [Short window](#short-window) |
| AC10 · Comms and Reader pickers stay popovers on touch | [Comms and Reader](#comms-and-reader) |
| AC11 · focus returns to the control that opened the sheet | [Epic chips and focus](#epic-chips-and-focus) |
| AC12 · a dimmed tap over Open details closes only the sheet, keeping the draft | [Open details with a draft](#open-details-with-a-draft) |
| AC13 · a pick that removes the row takes the sheet with it; the page still works | [A row that leaves the view](#a-row-that-leaves-the-view) |
| AC14 · holding the title or dimmed area starts no row drag | [Holding still](#holding-still) |
| AC15 · a very long name takes at most two lines, ref and tick visible | [Target sizes and long names](#target-sizes-and-long-names) |
| AC16 · a failed save restores the old value, says so, and the sheet reopens | [A failed save](#a-failed-save) |
| Added · the row's Epic chip offers "No epic" on touch, as the sheet from ⋯ does | [Epic chips and focus](#epic-chips-and-focus) |

## Before

At 390px on main, the Epic submenu starts off the left edge of the screen, and the chip's popover cuts names short.

![](mobile-pickers-image-1.png)

## Epic from the menu

⋯ → Epic…, scroll to the last of 20 epics, pick it.

![](mobile-pickers-image-2.png)

## Every list

Each list off a row (Epic is above). The Due date chip opens straight on the calendar.

![](mobile-pickers-image-3.png)

## Epic chips and focus

The same rows from the row chip and the Open details chip, with "No epic" in both. After Escape, focus is back on the chip (outlined).

![](mobile-pickers-image-4.png)

## Target sizes and long names

Measured boxes. A wrapping name and an unbroken one both stop at two lines.

![](mobile-pickers-image-5.png)

## Closing without picking

The clip counts PATCH requests across all three closes.

![close with ×, dimmed tap and Escape](mobile-pickers-video-6.gif)

## Calendar

Panels 1–2 pick the 15th. Panels 3–4 reopen it from the chip: saving a time keeps the sheet up, and tapping the day again closes it.

![](mobile-pickers-image-7.png)

## Tablet and desktop

A touch tablet at 1024×768 gets the sheet, centred.

![](mobile-pickers-image-8.png)

A mouse at 1280px keeps the submenu and the popover.

![](mobile-pickers-image-9.png)

![](mobile-pickers-image-10.png)

## Short window

At 1280×500 with a mouse: the submenu fits, and End reaches the last epic. This already shipped on main while the spec waited; the branch adds the regression test. A still can't show a wheel; `picker-submenu-short-window.spec.ts` pins that it reaches the end too.

![](mobile-pickers-image-11.png)

## Comms and Reader

![](mobile-pickers-image-12.png)

## Open details with a draft

![](mobile-pickers-image-13.png)

## A row that leaves the view

![](mobile-pickers-image-14.png)

## Holding still

The ring marks where the finger is down. No row lifts.

![](mobile-pickers-image-15.png)

## A failed save

![](mobile-pickers-image-16.png)
