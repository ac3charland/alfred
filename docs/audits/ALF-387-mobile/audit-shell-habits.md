# ALF-387 audit: shell and habits (390x844, touch)

Audited 16 shell and habits states: 20 findings (2 high, 13 medium, 5 low). Highest: the drawer cannot scroll, and the habit create/edit dialog sits where the keyboard opens (both from code and geometry, not reproduced). The full-screen search sheet and habit day-editor sheet are largely good; login and account menu fit. The command palette is keyboard-only, so unreachable on a phone and not flagged. Most target-size issues belong in the IconButton, Button, Input, DropdownMenu and Chip atoms. Probe artifact, do not act on it: the '<16px inputs' numbers (e.g. 15px habit name) are false. A Playwright fullPage screenshot resets pointer:coarse emulation; verified with a two-line page (before: coarse true, 16px; after: coarse false, 14px), and the built CSS gives 16px. The 16px rule in globals.css works.

Screenshots and probes: shots/shell and shots/tasks (19-25). Code paths are relative to frontend.

## High

### SH-01 shell drawer (scroll)
The navigation drawer cannot scroll. Once folders or projects run past the screen height, the lower rows and Completed are unreachable (the dialog also locks body scroll). On a short landscape phone below 768px wide this happens with the current seed.

- Evidence: components/shell/shell-mobile-nav.tsx:64 (content is fixed top-0 bottom-0 with display:block) and :80 ('overflow-y-auto px-2' has no height, flex-1 or min-h-0, so it grows with its content). Static reading, not reproduced; shell/02-drawer-tasks.png shows content ending at y=541 with 4 folders.
- Fix: shell-mobile-nav.tsx: add 'flex flex-col' to DialogContent; change the nav wrapper to 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-[env(safe-area-inset-bottom)]'.

### SH-02 habits new/edit dialog (keyboard)
New habit and Edit habit are vertically centred FormDialogs that auto-focus the name field, so the iOS keyboard opens over Cancel/Create habit and over the chip popovers. Creating a habit means dismissing the keyboard repeatedly.

- Evidence: tasks/22-habits-new-form.json: dialog y=264-580, buttons y=523-556; 23-habits-new-form-criterion.json: popover y=470-598. A portrait iOS keyboard leaves about 508px or less. components/atoms/dialog.tsx:48-51 (top-1/2, no max-h, no visualViewport); habit-sentence-form.tsx:184-186 (auto-focus). Inferred from geometry; the capture has no keyboard.
- Fix: atoms/dialog.tsx: FormDialog renders as BottomSheetDialog under MOBILE_QUERY/TOUCH_QUERY (it already tracks visualViewport), with a scrolling body, pinned actions and max-h. In habit-sentence-form.tsx skip the auto-focus on touch when `initial` is set (editing).
- Shared pattern: FormDialog becomes a bottom sheet on touch

## Medium

### SH-03 habits grid (overflow)
A long unbroken habit name widens the whole Habits page: main scrolls sideways by 270px and the card title is cut off at the screen edge.

- Evidence: tasks/20-habits-grid.json: mainOverflowPx 270, main scrollWidth 660, h2 width 627; 20-habits-grid.png third card. habit-card.tsx:37-38; app-shell.tsx:110 (main has overflow-y-auto, so x overflow becomes a sideways pan).
- Fix: habit-card.tsx:38 add 'min-w-0 break-words [overflow-wrap:anywhere]' to the h2 (see SH-04 for the wrapper). As a safety net add 'min-w-0 overflow-x-clip' to <main> in app-shell.tsx:110; other surfaces also report main overflow (code backlog 175px, comms people 93px).
- Shared pattern: Shell <main> never pans sideways; user titles use break-words

### SH-04 habits grid (other)
The habit's options button is orphaned onto its own line at the far left under the title on some cards and right-aligned on others. Its menu then opens against the left screen edge.

- Evidence: tasks/20-habits-grid-fold.png: first card's ellipsis at x=33,y=175, second card's at the right. 24-habits-options-menu.png: menu at x=5. habit-card.tsx:37-41 (flex-wrap header with a flex-1 spacer).
- Fix: habit-card.tsx: header 'flex items-start gap-2'; wrap h2 and summary in 'flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2'; drop the spacer; keep HabitMenu as a shrink-0 sibling.

### SH-05 habits new/edit dialog (tap-target)
The '+' (add criterion, required to create a habit) is 17px wide. Wrapped criterion chips and the allowance chip stack with under 1px between rows, so mis-taps open the wrong editor.

- Evidence: tasks/22 json: 'Add a criterion' 17x35. 25-habits-edit-form.json: chip rows y=402-437, 438-472, 472-509; 25-habits-edit-form.png. habit-sentence-form.tsx:36-47, :244 (leading-[2.2]), :316.
- Fix: SLOT_CLASS add 'touch:min-h-11 touch:min-w-11 justify-center'; CHIP_CLASS and LOCKED_SLOT_CLASS add 'touch:min-h-11'; line 244 add 'touch:leading-[3.5]' so rows keep 8px apart.
- Shared pattern: Chip atom touch height

### SH-06 habits criterion popover (tap-target)
The criterion picker and editor are dense desktop popovers: 28px option rows 2px apart, and by class about 24px comparator rows and 22-30px fields, opened from inside a dialog with the keyboard up. The count/duration target field also has no inputMode or enterKeyHint.

- Evidence: tasks/23-habits-new-form-criterion.json: four options 222x28, pitch 30. habit-sentence-form.tsx:322-333; criterion-editor.tsx:114-184 (field sizes computed from classes, not captured).
- Fix: On touch: OptionButton 'touch:min-h-11', fields 'touch:h-11', buttons 'touch:h-11'; criterion-editor.tsx:152 add inputMode ('numeric' for count and duration) and enterKeyHint='done'. Better: show the editor in the same sheet (SH-02) instead of a nested popover.
- Shared pattern: Responsive popover: bottom sheet on touch

### SH-07 shell drawer (tap-target)
Folder options and Create folder are 20x20px, 4px from the folder link. The ellipsis menu is the only way to reorder a folder on a phone, so a miss navigates and closes the drawer.

- Evidence: shell/02-drawer-tasks.json: 'Options for ...' 20x20 at x=191 (link ends at 187), 'Create folder' 20x20; nav rows 36px with 2px gaps; switcher segments 35x28. folder-nav-menu.tsx:44, folder-nav.tsx:146, icon-button.tsx:34, lib/ui/nav-link-class.ts, view-switcher.tsx:166.
- Fix: IconButton atom: touch hit area of 44px for every size (real box 'touch:h-11 touch:w-11' here, since it is stacked); navLinkClass add 'touch:min-h-11'; view-switcher segment 'touch:min-h-11'.
- Shared pattern: IconButton/nav link touch size

### SH-08 shell drawer (density)
The drawer is only 224px of the 390px screen, so folder names truncate to 'Househ...' beside their two count badges while 166px of dimmed overlay sits unused.

- Evidence: shell/02-drawer-tasks.png; shell-mobile-nav.tsx:64 ('w-56').
- Fix: shell-mobile-nav.tsx:64 'w-[min(85vw,20rem)]'; the desktop sidebar stays w-56.

### SH-09 shell header (tap-target)
Header hamburger, search and account buttons are 32x32, and search and account are 4px apart. These are the most-tapped controls in the app.

- Evidence: shell/01-header.json: 32x32 at x=16, 306, 342 (gap 4px). shell-mobile-nav.tsx:49, mobile-search.tsx:46, account-menu.tsx:60 (IconButton lg); app-shell.tsx:103 (gap-1).
- Fix: icon-button.tsx:36 lg: add 'touch:h-11 touch:w-11'; app-shell.tsx:103 'gap-1 touch:gap-2'.
- Shared pattern: IconButton touch size

### SH-10 account / folder / habit menus (tap-target)
Dropdown items are 32px high, with destructive items (Sign out, Delete, Delete habit) close below ordinary ones. The day editor already hand-patches its one item to 44px, so menus behave inconsistently.

- Evidence: shell/07-account-menu.json, 03-drawer-folder-options.json, tasks/24-habits-options-menu.json: all 32px, 9px between last pair. atoms/dropdown-menu.tsx:40,88,113; day-editor.tsx:550.
- Fix: dropdown-menu.tsx: add 'touch:min-h-11 touch:text-[15px]' to Item, CheckboxItem and SubTrigger, and remove the override at day-editor.tsx:550.
- Shared pattern: DropdownMenu atom touch rows

### SH-11 habits / forms / login (tap-target)
Primary buttons and login fields are 32-36px: New habit, Cancel, Create habit, Save changes, Email, Password, Sign in. Skip panel and day editor override to 44px by hand, so the same buttons differ between screens.

- Evidence: tasks/19, 20, 25 json (32px); shell/09-login.json (36px). atoms/button.tsx:28-31, atoms/input.tsx:13; skip-panel.tsx touch overrides.
- Fix: button.tsx sizes default/sm/icon add 'touch:min-h-11'; input.tsx add 'touch:h-11'; then drop the hand overrides.
- Shared pattern: Button/Input atom touch height

### SH-12 habits grid (other)
The history grid has no dates. Columns are unlabelled and the only date text is a hover title, so on a phone you must open a day's editor to learn which day a square is.

- Evidence: tasks/20-habits-grid.png (only M/W/F/S labels). history-grid.tsx:151-190; history-cell.tsx:96 (title={name}).
- Fix: history-grid.tsx: add a month label row inside the RTL scroll strip (label the column where a month starts), plus a matching spacer above the weekday labels.

### SH-13 habits grid (navigation)
The daily action, logging today, is one unlabelled 38px square whose position moves with the weekday, at the top right of a roughly 575px card. With three habits the page is 2014px, so the other habits' today squares are far off screen.

- Evidence: tasks/20-habits-grid-fold.png and .json (card about 575px; grid 318px plus a stats block of about 180px; docScrollHeight 2014). habit-card.tsx:36-45; stats-rail.tsx:41-75.
- Fix: On touch add a full-width 44px 'Log today' button under each card header that opens the existing BottomSheetDialog for today (history-grid openDate). Lay the five stat figures out as one 'touch:grid touch:grid-cols-5' row to shorten cards.

### SH-14 habits empty state (shared EmptyState) (typography)
Empty-state title and description are nearly invisible on a phone outdoors (about 2.5:1 and 2:1 contrast). Habits also shows two identical New habit buttons.

- Evidence: tasks/19-habits-empty.png; atoms/empty-state.tsx:23,25 (text-muted-foreground/50 and /40); habits-view.tsx:84-93 and 103-112. Contrast computed from tokens.
- Fix: empty-state.tsx: title 'text-muted-foreground', description 'text-muted-foreground' with no alpha; pass the habits CTA through EmptyState's action prop and hide the header button when the list is empty.
- Shared pattern: EmptyState atom

### SH-15 shell drawer / sidebar (landscape phone, tablet) (hover-only)
At 768px and wider touch devices (an 844px landscape phone) get the sidebar with folder options at opacity 0 until hover, so the menu is invisible.

- Evidence: components/tasks/folder-nav.styles.ts:24-28 ('md:motion-safe:opacity-0'). Code reading; not in the 390px capture.
- Fix: Gate on pointer, not width: 'opacity-100 [@media(hover:hover)]:motion-safe:opacity-0 ...group-hover...' (or 'md:...' plus 'touch:!' equivalent as a shared variant); same for the drag handle at :37-39.
- Shared pattern: Hover-reveal only on hover-capable devices

## Low

### SH-16 search sheet (tap-target)
'Show completed' works only on its 16x16 box; tapping the label does nothing.

- Evidence: shell/06-search-query.json: checkbox 16x16; atoms/checkbox-field.tsx:43-63 (label has no click handler).
- Fix: checkbox-field.tsx: make the whole row the role=checkbox button (44px min on touch).
- Shared pattern: CheckboxField atom

### SH-17 habits stats (typography)
Stat labels and weekday letters are 10px, and the explanations of 'hit rate' and 'misses left' exist only as hover titles.

- Evidence: tasks/20-habits-grid.json tinyText (10px, 11px); stats-rail.tsx:63,69,141; history-grid.tsx:141.
- Fix: 'touch:text-xs' on the labels; show the two explanations as visible captions or a tap popover.

### SH-18 habits day editor (other)
A count criterion is an empty unlabelled box with no target or placeholder, so it reads as a blank block and the goal is not visible while logging.

- Evidence: tasks/21-habits-day-editor-fold.png ('Glasses of water', target 3 not shown); day-editor.tsx:223-233, 303-323.
- Fix: day-editor.tsx: pass placeholder={formatTarget(criterion)} or show the target under the label; use inputMode='numeric' for counts.

### SH-19 toasts (safe-area)
The toast region is 384px wide and anchored right-4 on a 390px screen, so it starts 10px off the left edge and a full-width emphasis toast is clipped.

- Evidence: components/shell/toast-viewport.tsx:96 and :32. Computed from classes; no toast captured.
- Fix: 'fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] sm:left-auto sm:w-full sm:max-w-sm'.

### SH-20 login (keyboard)
Login fields lack password-manager and keyboard hints.

- Evidence: components/auth/login-form.tsx:62-86 (autoComplete='email', no enterKeyHint).
- Fix: Email: autoComplete='username', autoCapitalize='none', enterKeyHint='next'; password: enterKeyHint='go'.
