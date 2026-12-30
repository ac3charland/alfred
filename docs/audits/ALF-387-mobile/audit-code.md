# ALF-387 mobile audit: Code module (390x844, touch)

Audited all 19 code states. Worst problems: Backlog/Needs-human-action scroll sideways 175px with a badge painted over the reorder buttons; the reorder cluster crushes titles; FormDialog has no height limit or keyboard handling; DropdownMenu overflows the screen width (453px on 390); and card launch chips are 26px, 6px apart. Most target-size issues are fixable in atoms (Button, DropdownMenu, IconButton, CardChip) with the existing touch: variant. Fine: story sheet layout (44px close, pinned thumb-reach action bar, spec row), drawer project list (truncates cleanly), status submenu fits, empty states. Not reported: probe shows 14px dialog inputs, but the built CSS gives 16px under a coarse pointer in a headless check, so globals.css handles iOS zoom (likely a capture artifact; worth one real-device check). Header 32px icons belong to the shell audit. Gate dialog, spec reader and keyboard-open states were not captured.

## CODE-01 [high] Backlog, Needs human action (overflow)

A long epic name makes its badge 536px wide. The page scrolls sideways by 175px and the badge paints over the reorder chevrons (ALF-17 and ALF-21 rows).

- Evidence: shots/code/03-backlog.png, 05-needs-human-action.png; 03/05 json mainOverflowPx=175, offscreen epic span w=536; frontend/components/code/backlog/backlog-row.tsx:130-133; frontend/components/atoms/badge.tsx:11 (base shrink-0)
- Fix: backlog-row.tsx:130 give the epic Badge className="flex min-w-0 max-w-full shrink", wrap the name in <span className="truncate">, make the ref span shrink-0. Do the same (truncate) for the project Badge at :127 and add min-w-0 to the footer div at :126.
- Shared pattern: Badge: a truncating form (min-w-0 max-w-full shrink) for any badge holding user text

## CODE-02 [high] Backlog, Needs human action (density)

The six-button reorder cluster takes about 140px of the 358px row, leaving a title column of about 115px. An 80-character title wraps to 8 lines and rows are up to 290px tall (about 2.5 stories per screen). The six 44px boxes touch with no gap under the scrolling thumb, and a stray tap silently re-ranks.

- Evidence: shots/code/03-backlog-fold.png (ALF-11 row is about 300px), 05-needs-human-action.png; frontend/components/code/backlog/backlog-row.tsx:105,137-193
- Fix: Below the touch condition, replace the three button columns with one 44px "Reorder <ref>" overflow menu holding the six actions with visible labels (the pattern of story-detail/priority-menu.tsx), or keep only up/down plus that menu. Title then gets the full width; put the menu button on the badge footer line. backlog.test.tsx md:h-5 assertions need updating.
- Shared pattern: PriorityMenu-style "row actions" menu shared by BacklogRow and the story sheet

## CODE-03 [high] New story, New epic, New project dialogs (FormDialog, app-wide) (keyboard)

FormDialog is centred on the layout viewport with no max-height and no internal scroll. iOS does not shrink that viewport for the keyboard, so the autofocused new-story dialog (y 214-630) puts Create (y 573) behind a keyboard of roughly 340px. The 542px New project dialog cannot fit the visible area, and in landscape (390px tall) its title and buttons are off screen with no way to scroll to them. Keyboard behaviour is derived from code, not captured.

- Evidence: shots/code/10-new-story-dialog-fold.png, 13-new-project-dialog-fold.png (card y 151-693); frontend/components/atoms/dialog.tsx:61-86 and 124-145; dialog.tsx itself documents the iOS behaviour for SheetDialog
- Fix: In atoms/dialog.tsx make FormDialog on a phone behave like BottomSheetDialog (useVisualViewport placement: bottom inset, maxHeight=viewport.height-16, pb safe-area, overflow-y-auto, footer pinned). Minimum: add max-h-[calc(100dvh-2rem)] overflow-y-auto to dialogContentVariants. This also puts Cancel/Create in thumb reach and removes the edge-to-edge rounded card at x=0.
- Shared pattern: FormDialog (atoms/dialog.tsx) + use-visual-viewport

## CODE-04 [high] Backlog project filter (also Change epic and any long-label menu) (modal)

The Filter by project menu is 453px wide on a 390px screen; the long project name is cut off at the screen edge with no ellipsis. The atom also has no max-height and uses overflow-hidden, so a menu taller than the free space (status filter is 298px; landscape is 390px tall) clips items that cannot be scrolled to (height part from code).

- Evidence: shots/code/18-backlog-project-filter-fold.png; 18 json fixed div w=453, item w=443; frontend/components/atoms/dropdown-menu.tsx:22-30 and 139-147
- Fix: DropdownMenuContent and SubContent: add collisionPadding={8}, max-w-[calc(100vw-1rem)], max-h-(--radix-dropdown-menu-content-available-height), overflow-y-auto overflow-x-hidden (drop overflow-hidden). Wrap labels in min-w-0 truncate spans: project-filter-menu.tsx:44-52, story-detail-modal.tsx epic items (name span).
- Shared pattern: DropdownMenuContent atom

## CODE-05 [high] Board story cards (tap-target)

Refine in Claude Code and Skip to Development are 26px chips stacked 6px apart. A mis-tap on Skip writes a state change and opens a Claude tab. Implement and Review PR are also 26px.

- Evidence: shots/code/02-board-fold.png; 02-board.json rects y=423-449 and 455-481, h=26; frontend/components/atoms/card-chip.tsx:30-35; frontend/components/code/story-card.tsx:99-111
- Fix: CARD_CHIP_CHROME add touch:min-h-11 touch:px-3; story-card.tsx:100 use touch:gap-2 (or touch:flex-col touch:items-start).
- Shared pattern: CardChip atom

## CODE-06 [medium] All code screens (toolbar, filters, dialogs, story action bar, menus) (tap-target)

Every Button size="sm" and every dropdown item is 32px: board toolbar, both filter triggers, Cancel/Create, the whole story-sheet action bar (the primary Implement button included), status/priority/more/filter menu rows. Menu rows are contiguous.

- Evidence: 02 json toolbar h=32; 06 json action bar h=32; 07/08/15/19 json menu items h=32; frontend/components/atoms/button.tsx:31-35; frontend/components/atoms/dropdown-menu.tsx:45-49,87-92,121-125
- Fix: button.tsx: size default/sm/icon add touch:min-h-11 (icon also touch:min-w-11). dropdown-menu.tsx: item, checkbox item and sub-trigger add touch:min-h-11. Remove the local w-8 on more-actions-menu.tsx (use size icon).
- Shared pattern: Button and DropdownMenu atoms with the touch: variant

## CODE-07 [medium] Board epic header, dashboard PR card, drawer Projects, colour picker (tap-target)

Icon controls are 20-28px: New story (+) and Epic actions are 28px and touching; New project (+) is 20px; PR ratio options is 24px; colour swatches are 22px with 8px gaps. The + is the main create action on the board.

- Evidence: 02 json 28x28 at x=309 and 337; 12 json 20x20; 04 json 24x24; 16 json 22x22; frontend/components/code/board/epic-block.tsx:265-295; frontend/components/atoms/icon-button.tsx:35-40; frontend/components/code/project-nav.tsx:122-130; frontend/components/code/project-color-picker.tsx:86,94
- Fix: icon-button.tsx: add touch:h-11 touch:w-11 to all sizes (or a touch: pseudo-element hit area). epic-block.tsx h-7 w-7 add touch:h-11 touch:w-11. color picker: touch:size-11 on the button with the 22px disc centred, popover w-auto.
- Shared pattern: IconButton atom

## CODE-08 [medium] Board epic header (typography)

A long epic name is squeezed into about 105px and wraps to 8 lines (170px header); the ref breaks as "ALF-" / "2". Name, ref, blocked badge and two buttons all compete on one row.

- Evidence: shots/code/02-board.png second epic; frontend/components/code/board/epic-block.tsx:232-262
- Fix: Inside DisclosureToggle wrap name+ref in <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">; name min-w-0 break-words; ref shrink-0 whitespace-nowrap. On touch, render the blocked badge inside that wrapping line (or in the notes row) so it does not take header width.

## CODE-09 [medium] Board swimlanes (scroll)

Seven 240px lanes form a 1728px strip inside a 340px window with no snapping. Lanes rest half cut off and reaching later states takes several imprecise swipes.

- Evidence: 02 json hScrollers scrollWidth=1728 clientWidth=340; shots/code/02-board-fold.png; frontend/components/code/board/epic-block.tsx:320; frontend/components/code/swimlane.styles.ts:7
- Fix: epic-block.tsx:320 add max-md:snap-x max-md:snap-mandatory; laneBaseClass add max-md:snap-start max-md:w-[calc(100%-2.5rem)] so one lane plus a peek shows. Check drag auto-scroll with snapping; optionally disable snap while dragging.

## CODE-10 [medium] Dashboard lines-changed chart (/code and /code/dashboard) (overflow)

Axis labels cannot shrink below their nowrap width, so the label row is wider than the bar row. The page scrolls sideways 10px and labels drift from their bars: "Dec 20" (centre x about 352) sits under the Dec 27 bar, while the Dec 20 bar is near x 318.

- Evidence: shots/code/01-landing-fold.png; 01 and 04 json mainOverflowPx=10; frontend/components/atoms/bar-line-chart.tsx:166-180
- Fix: bar-line-chart.tsx:175 add min-w-0 to each label span (keep overflow visible); consider showing every third label below sm and right-aligning the last one.
- Shared pattern: BarLineChart atom

## CODE-11 [medium] Dashboard queue widgets (typography)

Ref, title and a long uppercase state chip share one 28px line, so titles truncate to a few words ("Draft the inbou...", "Bug: the board o..."). Rows are 28px with 2px gaps.

- Evidence: shots/code/04-dashboard.png; 04 json rows h=28; frontend/components/code/dashboard/queue-widget-row.tsx:28-38; queue-widget.tsx:64-70
- Fix: On touch use two lines: title (line-clamp-2) on top, ref and StateChip below; row touch:min-h-11 touch:py-2. Header ViewLink (queue-widget.tsx:55) touch:min-h-11.
- Shared pattern: Compact story row shared by QueueWidgetRow and BacklogRow (title line + meta line)

## CODE-12 [medium] Board description, cloud environment, epic notes (hover-only)

The edit pencil is opacity-0 until hover, so on a phone these read as static text that unexpectedly opens an editor when tapped. The triggers are 20px tall.

- Evidence: shots/code/02-board-fold.png ("Default deny.", description have no affordance); 02 json h=20; frontend/components/atoms/inline-note-field.tsx:74-91
- Fix: inline-note-field.tsx: pencil add touch:opacity-100; trigger add touch:min-h-11.
- Shared pattern: InlineNoteField atom

## CODE-13 [medium] New story dialog (CheckboxField, app-wide) (tap-target)

Only the 16px box toggles "Needs refinement"; tapping the label or hint does nothing.

- Evidence: 10 json checkbox 16x16; frontend/components/atoms/checkbox-field.tsx:48-66
- Fix: Make the whole row (box, label, hint) the role="checkbox" button, touch:min-h-11.
- Shared pattern: CheckboxField atom

## CODE-14 [medium] New project, New story, New epic forms (keyboard)

No keyboard hints: GitHub link has no url keyboard and can auto-capitalise or autocorrect; Ticket key and environment fields autocorrect too. No enterKeyHint. In New project the return key does nothing.

- Evidence: frontend/components/code/new-project-dialog.tsx:109-176 (no inputMode, autoCapitalize, onKeyDown); new-story-dialog.tsx and new-epic-dialog.tsx TextField have Enter handling but no enterKeyHint
- Fix: GitHub link: type="url" inputMode="url" autoCapitalize="none" autoCorrect="off"; key: autoCapitalize="characters" autoCorrect="off" spellCheck={false}; environment: autoCapitalize="none" autoCorrect="off"; wrap in <form onSubmit> and set enterKeyHint="done"/"next". All fields autoComplete="off".
- Shared pattern: A form wrapper in FormDialog so return submits everywhere

## CODE-15 [medium] Story sheet (tap-target)

The Change epic breadcrumb trigger is 16px tall; the title edit button is 28px; Refinement PR and View in repo links are 20px. A long epic name in the breadcrumb wraps centred and reads oddly.

- Evidence: 06 json Change epic 153x16, links h=20; shots/code/09-story-blocked-fold.png; frontend/components/code/story-detail-modal.tsx EpicBreadcrumb DropdownMenuTrigger (className "group/epic ..."); frontend/components/code/story-detail/pr-link.tsx:30-35
- Fix: Trigger add text-left touch:min-h-11; ExternalAnchor add touch:min-h-11; EditableTitle button touch:min-h-11.

## CODE-16 [medium] Story sheet, blocked story (navigation)

A blocked story's main next step, Unblock, is hidden in the ellipsis menu. The action bar shows only a "Blocked" status button, priority and ellipsis with the primary slot empty.

- Evidence: shots/code/09-story-blocked-fold.png; frontend/components/code/story-detail/action-bar.tsx:30-53; more-actions-menu.tsx (Unblock item)
- Fix: action-bar.tsx: when state is blocked, render "Unblock to <lane>" (transitions.unblock) as the flex-1 primary button.

## CODE-17 [medium] Landscape phones: story modal, backlog, dialog close (other)

The code surfaces gate mobile layout on width (<768px), not the app's touch condition. A phone in landscape (844px) gets the desktop story card with hover pencils, 20px backlog chevrons and the small dialog close. From code; not captured.

- Evidence: frontend/components/code/story-detail-modal.tsx (useMediaQuery(MOBILE_QUERY)); frontend/components/code/backlog/backlog-row.tsx:105-106 (md:h-5); frontend/components/atoms/close-button.tsx dialog variant (md:h-auto); lib/hooks/use-media-query.ts:12-19
- Fix: Use TOUCH_QUERY in story-detail-modal.tsx and touch: in place of md: sizing in backlog-row.tsx, close-button.tsx, board-toolbar.tsx.
- Shared pattern: touch: / TOUCH_QUERY as the only mobile condition for target sizing

## CODE-18 [low] Dashboard chart (other)

The 4-week average line rises above the plot and crosses the card's date/average text, because the axis ceiling ignores the averages. Not phone-specific. Axis text is also 9.5-10px.

- Evidence: shots/code/01-landing-fold.png; frontend/components/atoms/bar-line-chart.tsx:106 and 113,175
- Fix: ceiling = niceCeiling(max of values AND non-null averages); raise axis text to text-[11px].
- Shared pattern: BarLineChart atom

## CODE-19 [low] Board story cards (typography)

Card titles are meant to clamp at two lines but show four, because "block" overrides line-clamp's display.

- Evidence: shots/code/02-board-fold.png ALF-11/ALF-20; frontend/components/code/story-card.tsx:96; same string in board/board-dnd-provider.tsx ghost
- Fix: Remove the block class next to line-clamp-2.

