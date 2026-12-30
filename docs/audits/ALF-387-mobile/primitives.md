# ALF-387 static audit: shared primitive layer

Method: static reading only. All px are computed from Tailwind classes (spacing 4px; text-xs line 16px, text-sm line 20px). No probe JSON or screenshots existed, so none are cited. Nothing was run in a browser. Paths are relative to frontend.

## High

**P1. Mobile drawer cannot scroll.** components/shell/shell-mobile-nav.tsx:64,80. The content is `fixed top-0 bottom-0` with display block (no flex); the nav wrapper is `overflow-y-auto` with no height, flex-1 or min-h-0, so it grows to its content and never scrolls, while the dialog locks body scroll. Rows past about 741px (844 tall, header about 103px) or 287px (landscape, 390 tall) are unreachable. Fix: `flex flex-col` on content, `min-h-0 flex-1 overflow-y-auto overscroll-contain` on the wrapper.

**P2. Dropdown menus have no max height or scroll.** components/atoms/dropdown-menu.tsx:24,134 (`overflow-hidden`, no max-h). "Move to" (task-row-menu.tsx:409) and other data-driven lists clip and cannot be scrolled. Fix in the atom: `max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto overflow-x-hidden overscroll-contain`, `collisionPadding={8}`.

**P3. FormDialog has no height limit, scroll, gutter or keyboard handling.** components/atoms/dialog.tsx:50-51. Centred `-translate-y-1/2`, `w-full` (0px side margin at 390), no max-h. Without their own max-h: digest pause, new/edit habit, new story/epic/project, add sender, person, purge, delete dialogs, recurrence editor. Digest pause estimate is about 694px (about 740 if the footer wraps), taller than a 664px Safari viewport, so the close button and footer are cut off with no way to scroll. Inside, a centred card also ignores the iOS keyboard. Four other dialogs use `max-h-[85vh]` (story-detail-modal:406, gate:259, epic-gate:181, epic-spec:64), where vh is the large viewport. Fix: base `max-h-[calc(100dvh-2rem)] overflow-y-auto w-[calc(100%-1.5rem)]`; better, FormDialog renders as BottomSheetDialog under MOBILE_QUERY (the atom already tracks visualViewport).

**P4. Touch behaviour is keyed to width (`md:`), not `touch:`.** A landscape phone (844px) or tablet gets desktop sizing with no hover (Tailwind v4 gates hover: behind hover:hover):
- task-row.styles.ts:162 and folder-nav.styles.ts:26: row and folder action menus are `md:motion-safe:opacity-0`, so invisible on touch.
- folder-nav.styles.ts:37-39: invisible drag handle (z-10) is still hit-testable over the folder icon.
- task-row.styles.ts:129,176: checkbox drops to 16px and the 44px overlay is removed (`md:after:hidden`).
- close-button.tsx:23: dialog close goes from 44px to about 26px.
- backlog-row.tsx:79: reorder buttons go to 20px.
Fix: replace these `md:` touch rules with `touch:` (invert to `touch:opacity-100`, etc.).

**P5. Atom hit areas are far below 44px and no atom has a touch size.**
| Control | Size | Source |
|---|---|---|
| IconButton sm / md / lg | 20 / 24 / 32 | icon-button.tsx:34-36 |
| row "More actions" | 24, no overlay | task-row-menu.tsx:256 |
| header hamburger, search, account | 32 | IconButton lg |
| New folder, New project, folder menu, calendar month arrows, clear time | 20 | size sm |
| Button default / sm / icon | 36 / 32 / 36 | button.tsx:28-31 |
| menu item (all three kinds) | 32 | dropdown-menu.tsx:40,88,113 |
| OptionButton | 36 | option-button.tsx:18 |
| Chip | about 33 | chip.tsx:21 |
| CardChip / ToggleButton | about 26 | card-chip.tsx:29, toggle-button.tsx:44 |
| Badge as button (due, repeat) | 20-22 | badge.tsx:18 |
| view switcher segment | about 35x28 in drawer | view-switcher.tsx:57 |
| nav link | 36 | lib/ui/nav-link-class.ts |
| CheckboxButton in CheckboxField | 16x16 | checkbox-field.tsx:53 |
| calendar day / Clear, Today | about 31x32 / 24 | calendar.tsx:134,161 |
| toast dismiss / text Close | 18 / 16 | close-button.tsx:15,17 |
| inline confirm check | 24 | inline-edit-field.tsx |
| DisclosureToggle inline | 16 | disclosure-toggle.tsx |
There are 28 IconButton call sites (18 sm) and 124 Button call sites. Fix: a shared `@utility tap-target` (the `relative` + `before:` overlay, gated on `touch:`; habits.styles.ts:48 and task-row.styles.ts:129 are two hand-rolled versions) built into IconButton, CloseButton, CheckboxButton, Chip, Badge(asButton), ToggleButton, CardChip; `touch:min-h-11` for Button, menu items, OptionButton, nav links. Stacked neighbours need real boxes, not overlays.

## Medium

**P6. CheckboxField label does not toggle.** checkbox-field.tsx:53,61: the label has no click handler (buttons are not labelled by it), so only the 16px box works. Used by search "Show completed". Fix: make the whole row the `role="checkbox"` button.

**P7. InlineEditField discards the draft when a scroll starts outside it.** inline-edit-field.tsx:74-86 cancels on document `pointerdown`, which fires at the start of any touch scroll. Affects folder rename/create and every EditableTextField (task, story titles). Fix: for touch pointers, cancel on a tap (pointerup with little movement, not pointercancel).

**P8. Popovers have no available-height or collision padding.** popover.tsx:31. Due-date popover is about 266x350px (calendar 256 wide, time row, footer); in 390px-tall landscape it can fit neither above nor below. Fix: `collisionPadding={8}`, `max-h-(--radix-popover-content-available-height) overflow-y-auto`; or a ResponsivePopover (bottom sheet on touch) as history-grid.tsx:92,194-198 already does by hand.

**P9. No `viewport` export: safe-area padding is inert.** app/layout.tsx (only `metadata`). Without `viewportFit: 'cover'`, every `env(safe-area-inset-*)` is 0 (dialog.tsx:204,431; action-bar.tsx:36; search-results-list.styles.ts:30) and standalone/landscape show letterbox bands. Also no `themeColor` or `colorScheme`. Fix: export viewport with all three, and in the same change pad the shell header (top/sides), main, drawer, toast, bulk bar and SheetDialog, or content will go under the notch and home indicator.

**P10. No `color-scheme: dark`.** app/globals.css:15. Native select lists, date/number inputs, scrollbars and the iOS keyboard follow light defaults; only due-date-picker.tsx:144 patches itself. Fix: `:root { color-scheme: dark }`.

**P11. Toasts overlap bottom controls and can leave the screen.** toast-viewport.tsx:96: `right-4 w-full max-w-sm` is 384px on a 390px screen, so the left edge is at -10px (visible for the `max-w-sm` emphasis toast, line 32). z-60 at bottom-4 covers the sheet action bar and inbox bulk bar. Fix: `inset-x-4 w-auto` on phones; safe-area bottom; lift above bottom bars or show at top on touch.

**P12. No pressed feedback.** No `active:` styles on controls (only drag cursors), and hover styles do not apply on touch, so taps show only the default iOS grey flash. Fix: `active:` background in Button, IconButton, OptionButton, Chip, nav link.

## Low

**P13. Edit pencils are hover-only.** inline-note-field.tsx:91, story-detail-modal.tsx:80, editable-notes.tsx:104 (dialog layout). Invisible on touch, though the text stays tappable. Fix: `touch:opacity-100`.

**P14. Text under 12px.** bar-line-chart.tsx:175 (9.5), view-switcher.tsx:70 (9), task-detail-panel.tsx:182 and history-grid.tsx:141 (10), calendar.tsx:109 and unit-field.tsx:37 (11).

## Fine
TextField/Input/Textarea (16px coarse rule, globals.css:258); FullScreenDialog, SheetDialog, BottomSheetDialog (dvh or visualViewport); mobile search (44px rows, overscroll-contain); shell root and sidebar use dvh; no h-screen or 100vh in code. ViewHeading, SurfaceCard, EmptyState, RatioBar, Spinner, StatusDot: no phone issue found. Command palette is keyboard-only, so not a phone surface. DialogCloseButton is 44px in portrait.

## Bypasses and repeated patterns
- Raw `<button>`/`<select>` outside atoms: few. habits/history-cell.tsx:94; native selects in recurrence-editor.tsx:191,294,312,351 and weekly-plan-view.tsx:100 (candidate Select atom). Inside atoms, calendar.tsx has 3 raw buttons. Ad-hoc sizing on atoms: further-reading.tsx:84, day-editor.tsx:129-564, skip-panel.tsx:78-92.
- `touch:` is used only in habits (6 class sets).
- Repeated by hand (extract): 44px target (mobileTapClass, habits overlay, CloseButton dialog, backlog-row h-11 md:h-5, capture-box min-h-11 md:min-h-0, day-editor `touch ? 'h-11'`); enlarged-icon-on-phone (task-row, task-row-menu, backlog-row); touch-visible hover action (rowActionsClass, folderActionsClass, three pencils); scrollable dialog `flex max-h-[85vh] flex-col` (4x, move into FormDialog); `md:hidden` / `hidden md:` pairs (19 lines).
