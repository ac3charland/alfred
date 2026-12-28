# ALF-387 audit: previous mobile fixes and their recurring root causes

Method: read-only. Sources were docs/demos, git log, the mobile e2e specs and demos, skill gotchas, the current frontend source and committed image baselines. No probe JSON was available to me and I started no server, so px figures are derived from Tailwind classes (1 unit = 4px) or read off committed baselines. Anything that depends on runtime layout is marked "computed".

## 1. Past fixes

| Fix | What broke | Root-cause class | How fixed | Kind | Files |
|---|---|---|---|---|---|
| ALF-88 mobile hover icons | Row +/kebab only on group-hover | hover-only | `rowActionsClass`, always shown below `md` (folder kebab mirrors it) | local, `md:` | task-row.styles.ts, folder-nav.styles.ts |
| ALF-86 mobile item cards | 16px checkbox, badges crushing titles, 14px reorder chevrons | sub-44 target; row overflow | cards, meta footer, `mobileTapClass`, 44px chevrons | local | task-row*, backlog-row.tsx |
| mobile-task-card-spacing | padding, empty columns | density | class tweaks | one-off | task-row* |
| ALF-89 mobile drag | swipe read as drag | drag vs scroll | `RowMouseSensor` + `RowTouchSensor` (250ms) | shared | lib/dnd/pointer-sensor.ts, both DnD providers |
| editor-spacebar, ALF-239, ALF-216, ALF-315 | drag guard bugs | drag (not mobile-specific) | sensor guards | shared | lib/dnd |
| ALF-90 search focus in drawer | drawer autofocused search, keyboard popped | autofocus raises keyboard | `onOpenAutoFocus` preventDefault | per-dialog | shell-mobile-nav.tsx |
| mobile-inbox-overflow | 100vh page scrolled | 100vh | `min-h-dvh` | shell-wide | app-shell.styles.ts, layout, login |
| ALF-99 notes truncate | grid item min-content blew card out | missing min-w-0 | `min-w-0` on collapse inner | one-off | task-row.tsx |
| ALF-102 add-subtask button | tap blurred input, box dismissed | blur-dismiss on touch | `pressingSubmitReference` | one-off | capture-box.tsx |
| ALF-98 Add button size | 32px | sub-44 | `min-h-11 md:min-h-0` | one-off | capture-box.tsx |
| ALF-115 input zoom | font under 16px | iOS focus zoom | global coarse-pointer rule | **systemic** | globals.css |
| ALF-118 + into kebab | two controls crowding | density | menu item `md:hidden` | local | task-row-menu.tsx |
| ALF-134 project buttons menu | toolbar wrapped | fixed-row overflow | filters fold into a menu below `md` | local | board-toolbar.tsx |
| ALF-138 modal close | 24px | sub-44 | `CloseButton variant="dialog"` | **shared atom** | close-button.tsx, dialog.tsx |
| ALF-145 plan fullscreen | iframe squeezed | cramped embed | `FullScreenDialog` | **shared atom** | dialog.tsx, weekly-plan-view.tsx |
| ALF-157 drawer stays open | switch closed drawer | navigation | no onNavigate | one-off | shell-mobile-nav.tsx |
| ALF-100 story detail | card unusable with keyboard | keyboard / visual viewport | `SheetDialog` + `useVisualViewport` | **shared** | dialog.tsx, story-detail/* |
| ALF-251 mobile search | portalled popover could not scroll in drawer | desktop popover on phone | `MobileSearch` on `FullScreenDialog` | shared | shell/* |
| ALF-349 Today titles | chips squeezed titles | row overflow | meta on own line below `md` | local | triage-row.tsx |
| ALF-350 publication title row | no min-w-0 / wrap | missing min-w-0 | atom gets `min-w-0`, controls wrap | atom + local | editable-text-field.tsx, publications-card.tsx |
| reader verbs one line | verbs wrapped | row overflow | reorder, tighter padding | one-off | post-row* |
| ALF-370 habits | 26px squares, desktop popover | sub-44; popover on phone | `touch:` variant, `TOUCH_QUERY`, `BottomSheetDialog`, 44px controls | **new mechanism, habits only** | globals.css, habits/*, dialog.tsx |
| ALF-114 splash, mobile-deep-link, ALF-87 snapshots | not layout bugs | - | - | - | - |

## 2. Mechanisms and adoption

| Mechanism | Adopted | Not adopted / duplicated |
|---|---|---|
| `touch:` / `TOUCH_QUERY` | habits only | Everything else uses `md:` / `MOBILE_QUERY` for touch concerns |
| `mobileTapClass` | task-row.tsx only | triage-row.tsx, and every other icon button |
| 44px sizing | hand-written `h-11 w-11 md:h-5` (backlog), `min-h-11 md:min-h-0` (capture Add), CloseButton dialog variant, habits `touch ? 'h-11'` | No size behaviour in `IconButton`, `Button`, `ToggleButton`, `DropdownMenuItem`, `PickerListItem`, `navLinkClass` |
| Sheets | `FullScreenDialog` (100dvh), `SheetDialog` (visual viewport, full height), `BottomSheetDialog` (visual viewport, bottom) | `FormDialog` has none of it; pickers/menus are still anchored popovers |
| dnd sensors | tasks + code board | fine |
| 16px input rule | global | fine, no latent cases found |

## 3. Findings (latent instances)

### High
- **H1 Nav drawer cannot scroll.** `shell-mobile-nav.tsx:61-82`: `DialogContent` is `fixed top-0 bottom-0` with no `flex flex-col` or overflow; the child `<div className="overflow-y-auto px-2">` (:80) has no height constraint, so it never scrolls. The desktop sidebar does it right (`app-shell.tsx:63`, `flex-1 overflow-y-auto` in a flex column). With enough folders/projects, or a landscape phone, the lower rows (Completed, later folders) are unreachable. Fix: `flex flex-col` on the content, `min-h-0 flex-1 overscroll-contain` plus bottom padding on the list.
- **H2 `FormDialog` has no max height, scroll or keyboard awareness.** `atoms/dialog.tsx:61-75, 103-123`: centred `top-1/2 -translate-y-1/2`, no `max-h`, no overflow. Affects new story/epic/project, person, add-sender, new/edit habit, recurrence, digest-pause. Content taller than the screen clips at both ends with body scroll locked. On iOS the keyboard covers the lower half (Save) because the layout viewport does not shrink. The four dialogs that do cap (`gate-dialog.tsx:259`, `epic-gate-dialog.tsx:181`, `epic-spec-modal.tsx:64`, `story-detail-modal.tsx:406`) repeat `max-h-[85vh]` by hand, and `vh` ignores keyboard and toolbars. Fix in the atom: on phone, reuse the `BottomSheetDialog` visual-viewport placement; otherwise `max-h-[calc(100dvh-2rem)] overflow-y-auto`.
- **H3 Menus cannot scroll.** `atoms/dropdown-menu.tsx:24,134`: Content and SubContent are `overflow-hidden` with no max height. The task menu's "Move to" submenu (`task-row-menu.tsx:479-505`) and Folder/Project/Epic select-subs list every folder/epic at about 32px each; past the viewport they are clipped and unreachable. Fix: `max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto` in the atom.

### Medium
- **M1 `md:` used where `touch:` is meant.** A landscape phone (844px, coarse) gets desktop controls: `task-row.styles.ts:129,141,156-167` (actions `opacity-0` until hover, no tap overlay, 16px checkbox), `folder-nav.styles.ts:26`, `close-button.tsx:23`, `capture-box.tsx:349`, `backlog-row.tsx:79`, `dialog.tsx:170` and `story-detail-modal.tsx:376` (`MOBILE_QUERY`, so no sheet). `use-media-query.ts:13-17` already documents why width alone is wrong. Fix: switch these to `touch:` / `TOUCH_QUERY`.
- **M2 Shared atoms are sub-44 on touch.** `icon-button.tsx:33-37` 20/24/32px; `button.tsx:29` sm 32px; `toggle-button.tsx` about 26px; dropdown items `py-1.5 text-sm` 32px; `nav-link-class.ts` 36px. Visible cases: header menu/search (lg 32px), folder and project kebab / + (sm 20px: `folder-nav-menu.tsx:44`, `project-nav.tsx:119`), calendar arrows 20px and days 32px (`calendar.tsx:80-95,134`), task kebab 24px (`task-row-menu.tsx:256`), reader/comms verb buttons 32px. Fix once in the atoms with `touch:` min sizes, then delete the hand-written copies.
- **M3 Today / Priority rows never got the tap targets.** `triage-row.tsx:128-161`: chevron is a 20x20 IconButton and checkbox 24x24, neither has `mobileTapClass`. These are primary "complete" actions. Fix: share a row-leading-controls primitive with task-row.
- **M4 `mobileTapClass` overlays collide (computed).** `task-row.styles.ts:66` gap-x-2 (8px), overlays `-inset-3` (12px). Chevron target spans -12..32, checkbox 16..52 (chevron box 0..20, checkbox 28..52 plus 12). The checkbox is later in DOM so it wins the 16px overlap, including the right 4px of the chevron glyph box: a tap there completes the task. The code comment claims they do not collide. Visual: `frontend/__image_snapshots__/tasks-taskrow--mobile-cards.png`. Fix: real 44px boxes, or asymmetric insets.
- **M5 Backlog rows: 3x44 reorder grid starves the title.** `backlog-row.tsx:79,115-195`; `frontend/__image_snapshots__/code-backlog--mobile-rows.png` at 390: controls take about 136px of 358px, titles wrap to 2-3 lines in about 125px and badges stack vertically. Six one-tap reorder buttons also invite mis-taps. Fix: below the breakpoint fold into one menu, as ALF-134 did (`board-toolbar.tsx:164`).
- **M6 Click-away cancels inline edits on scroll.** `inline-edit-field.tsx:75-90`: any document `pointerdown` outside calls `onCancel` and discards the draft, so starting a scroll swipe loses a rename/title edit. Same class as ALF-102. Fix: cancel on a completed tap (click), not pointerdown, or keep a dirty draft.
- **M7 Bulk bar spacer too small (computed).** `inbox-bulk-bar.tsx:253` reserves 80px, but `bulkBarClass` is `flex-wrap` (`inbox-bulk-bar.styles.ts:21-31`) with a count, about five buttons and Cancel, plus a readiness line: at 390px it wraps to 2-3 rows, roughly 130-180px, hiding the last inbox rows. Needs a live measurement. Fix: measure the bar, or use a compact phone layout.
- **M8 Information only in `title=` / hover.** Bulk bar disabled reasons `inbox-bulk-bar.tsx:266,283,341,375`; dispatch blocker `task-row-menu.tsx:464`; `comms/row-verbs.tsx:78`; `reader/post-row.tsx:483`; `comms/account-dot.tsx:63` failure reason; `bar-line-chart.tsx:132` bar values. Touch never shows them. `dropdown-menu-select-sub.tsx:56-60` already shows the hint inline; copy that pattern.

### Low
- **L1 Hover-only pencils**: `story-detail-modal.tsx:80`, `inline-note-field.tsx:91`, `editable-notes.tsx:104` (non-sheet) are `opacity-0` on touch. Add `touch:opacity-100` (a shared "edit affordance" class).
- **L2 Task title edit is double-click only** (`task-row.tsx:1046`); no menu item. Undiscoverable on touch. Add "Rename" to the row menu.
- **L3 Toast region off-screen**: `toast-viewport.tsx` `fixed right-4 w-full max-w-sm` = 384px at right:16 on 390, so the left edge is at -10px; only the emphasis toast (max-w-sm) reaches it. It also sits over the bulk bar. Use `left-4 right-4 w-auto`.
- **L4 `env(safe-area-inset-*)` is inert**: no `viewport` export with `viewportFit: 'cover'` in `app/layout.tsx`, so the insets in `dialog.tsx:204,431`, `action-bar.tsx:36`, `search-results-list.styles.ts:30` resolve to 0. No visible overlap today; decide one way before adding more.
- **L5 Compact subtask capture discards typed text on blur** (`capture-box.tsx:310-325`), e.g. keyboard "Done" or a stray tap. Keep the box open when non-empty.
- **L6 `vh` leftovers**: `project-suggest-popover.tsx:121` `max-h-[60vh]` is used above the keyboard in capture. Use the Radix available-height var or the visual viewport.

## 4. Recurring root causes (summary)
1. Fixes applied at the call site rather than the atom (tap size re-implemented four ways).
2. Two definitions of "mobile": `md:` (old) and `touch:` (ALF-370).
3. Overlays (dialog, menu, drawer) without a height cap, scroll or keyboard story; each surface learned it separately (inbox dvh, story sheet, search sheet).
4. Desktop event models: hover, `title`, double-click, blur / pointerdown dismiss.
5. Missing `min-w-0` / wrapping: fixed where found; no further certain instance from static reading.
