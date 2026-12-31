# ALF-387 tasks surfaces, 390x844 touch

States 01-18 (habits excluded). Every screenshot opened (fold only where it equals the full page), probe JSON summarised. Paths relative to frontend. Shots: shots/tasks.
"Computed" means derived from code, not seen in a capture.

## Fine
- No sideways page scroll on any state (overflowPx and mainOverflowPx 0). Long titles and the unbroken token wrap in Folder, Inbox and Completed.
- 01/02 landing, 07 completed, 16 plan empty (curl block scrolls inside itself), 18 full-screen plan (44px close, dvh).
- Probe's "<16px inputs" (13.5px notes, 14px title / subtask / time) is a false positive for real phones: the built CSS keeps `@media (pointer:coarse){input,textarea,select{font-size:16px}}`, and loading that CSS in a Chromium touch context gives 16px for `input.text-sm` and `textarea.text-[13.5px]`.

## High

### T1 Today / Priority / Plan: checkbox and chevron have no touch area (04, 05)
Checkbox 24x24 (x=57), chevron 20x20 (x=29), 8px apart, title link 8px right of the checkbox. components/tasks/triage-row.tsx:418-452 omits `mobileTapClass`, which task-row.tsx applies. Completing is the core action here.
Fix: give CheckboxButton a touch hit area shared by both rows (see T2 for geometry). Owner: atoms/checkbox-button.tsx + atoms/icon-button.tsx.

### T2 Folder / Inbox: checkbox overlay sits on top of the chevron (06, 09)
`after:-inset-3` (task-row.styles.ts:129) on both. Chevron visible x=33-53, overlay 21-65; checkbox x=61-85, overlay about 50-96. Overlap about 15px, checkbox is later in the DOM and wins: a tap on the right edge of the chevron completes a childless-of-active-work task (no undo toast). Overlay also reaches the first px of the title (x=93). And `md:after:hidden` removes it on landscape phones / tablets.
Fix: real boxes: chevron and checkbox in `touch:h-11 touch:w-8` hit boxes (drawn glyph unchanged), or overlay `-inset-y-3 -inset-x-1`; replace `md:after:hidden` / `md:h-4` with `touch:` variants.

### T3 A scroll or keyboard dismiss throws away typed text (computed)
lib/hooks/use-dismiss.ts:33-46 and atoms/inline-edit-field.tsx:179-189 dismiss on document `pointerdown`, which fires at the start of every swipe. Scrolling from outside the row cancels a title edit (draft discarded), closes Add subtask (text lost) and collapses Open details (page jumps under the finger). capture-box.tsx:310-319 also clears the compact input on blur (iOS keyboard Done).
Fix: in one shared hook, for pointerType touch dismiss on a tap (pointerup, moved <10px, no pointercancel); do not clear a non-empty compact capture on blur.

### T4 "More actions" and folder header controls are 24px (03, 06, 09)
More actions 24x24 (x=337), folder "+" 24x24, Collapse all 24x24. It is the only route to details, due, priority, move, delete. task-row-menu.tsx:256, folder-view.tsx:91, collapse-all-button.tsx (IconButton md).
Fix: atoms/icon-button.tsx:35-36 add `touch:h-11 touch:w-11` (or overlay) for sm/md, checked against neighbours.

## Medium

### T5 Due chip in Today / Priority is a button that does nothing (04, 05)
triage-row.tsx:478-480 passes no onSelect/onClear; due-date-chip.tsx:212 then returns the `asButton interactive` Badge. Same pill opens the picker in Folder/Inbox, and the priority chip beside it works. Rescheduling overdue work from Today needs a trip to the folder.
Fix: wire onSelect/onClear/onSetTime to updateTask in triage-row; and render a span when handlers are absent.

### T6 Triage rows: one-line titles, small link, wasted gutter (04, 05)
05 shows two identical "Renegotiate the annual homeowners ins..." rows. Title link is 24px tall in a 68px card and tapping the rest does nothing. Empty chevron spacer (and checkbox spacer for non-tasks) puts titles at x=89; task-row drops these on mobile. Non-task inbox rows show no type glyph, unlike Inbox.
Fix: triage-row.tsx:468 `line-clamp-2 break-words md:truncate`; stretch the link over the content column; :434 spacer `hidden md:block`; :454 render TypeGlyph.

### T7 Inline title edit breaks on phone (13)
Confirm check (20x20) drops under the input, left aligned, because `dissolveIntoGrid` = `display:contents` inside a mobile `flex-col`. The single-line input shows only the tail of a long title.
Fix: task-row.tsx (InlineEditField) drop `dissolveIntoGrid`, pass `className="md:contents"`; confirm `touch:h-11 touch:w-11`; enterKeyHint="done" in inline-edit-field.tsx.

### T8 Tapping a task does nothing (computed)
task-row.tsx title div has only onDoubleClick (rename). Details is two taps through a 24px button; rename has no visible route on a phone.
Fix: under TOUCH_QUERY a tap on the title column calls toggleDetails; add Rename to TaskRowMenu.

### T9 Detail panel narrow, notes clipped (11)
Panel indented 40px + 8px margin + 18px padding leaves 262px. Notes textarea fixed at 67px, URL and lines cut, nested scroll. task-detail-panel.tsx:126 (inline marginLeft), :125 px-[18px], :186-207 rows={3}.
Fix: below md use mx-2 and px-3 (marginLeft only at md+); autosize the textarea by extracting capture-box.tsx:215-233 to `useAutosizeTextarea`.

### T10 Inbox select mode row squeezes the title (computed, not captured)
task-row.tsx select branch: checkbox, glyph, `truncate` title and the whole meta cluster on one non-wrapping Button line; with due + priority chips about 130px remains for the title, at the moment you choose what to dispatch.
Fix: wrap title + RowMetaCluster in `rowContentColClass`, `line-clamp-2 whitespace-normal md:truncate`.

### T11 Bulk bar covers rows; disabled reasons are tooltip-only (computed)
inbox-bulk-bar.tsx:253 spacer h-20 (80px); at 390 the bar wraps to two rows (about 110px with pb-4) plus the readiness line (about 150px). Reasons for disabled Classify/Move/Send are `title=` only (:266,283,341,375). Buttons 32px.
Fix: measure the bar (useElementSize) for the spacer; 2x2 grid with `touch:min-h-11` on phone; put hints in the readiness line.

### T12 Capture box keyboard affordances (02, 03)
"Enter to capture · Shift+Enter for newline" is shown on phones, which have no Shift+Enter; Return submits so no newline is possible; no enterKeyHint. Capture button 73x32.
Fix: capture-box.tsx:422 hint `touch:hidden` (keep button right with ml-auto); :389 `enterKeyHint="send"`; button `touch:min-h-11`; decide whether touch Return should insert a newline instead.

### T13 Due date picker targets (15)
Month arrows 20x20, clear-time 20x20, Clear/Today 24px tall, days 31x32 with 2px gaps. Popover fits 390.
Fix: calendar.tsx:261 `touch:w-80`, :317 `touch:h-11`, arrows and footer buttons `touch:h-11`; popover.tsx max-h = available height with overflow-y-auto.

### T14 Menus: 32px items, no max height (08, 10, 14)
Items 32px and contiguous; destructive Delete one separator below Move to, and it deletes a subtree with no confirm or undo (completion asks first). Folder / Move to lists clip with many folders (computed): atoms/dropdown-menu.tsx:24,134 `overflow-hidden`, no max-h.
Fix in atom: `touch:min-h-11` on all item kinds, `max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto`; confirm delete when the task has subtasks.

### T15 Remaining small controls (02-06)
View inbox 85x24, Close 75x24 (inbox-screen.styles.ts:10), Show completed 124x26 (toggle-button.tsx:44), Select and Sort 32px (button.tsx:29), row due 22px and priority 20px (badge.tsx), folder description 20px (inline-edit-trigger).
Fix: `touch:min-h-11` in Button sm and ToggleButton, toggle links; Badge asButton gets a vertical-only overlay.

## Low
- T16 Blank reserved drop zone (38px) above every list, plus mb-8: 46-70px dead space (03, 06, 07), also in Completed where nothing can be dragged. task-list.tsx:344 and completed-view.tsx:269.
- T17 Cascade modal (computed): edge to edge (`w-full`), 32px buttons, and an unbroken title overflows. cascade-modal.styles.ts:11 `w-[calc(100%-2rem)]`, cascade-modal.tsx:46 `break-words`.
- T18 Toasts (computed): `right-4 w-full max-w-sm` = 384px, left edge -10px at 390, over the bulk bar. shell/toast-viewport.tsx:96 `inset-x-4 w-auto` on phone.
- T19 10px "Notes" label (task-detail-panel.tsx:182), 11px weekday letters (calendar.tsx:293), description pencil hover-only (inline-note-field.tsx:91, `touch:opacity-100`), "Full screen" pill covers plan content (weekly-plan-view.tsx:159, put it below the frame).
