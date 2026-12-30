# Mobile audit: comms (390x844, touch)

Comms audit at 390x844: 2 high, 9 medium, 4 low. The high ones are both on /comms/people: a long handle chip scrolls the page 93px sideways, and the handle editor rows overflow. Most other issues come from shared atoms: controls of 26-36px (Button, ToggleButton, OptionButton, TextField, menu items, DisclosureToggle, IconButton) and FormDialog having no max height, scroll or keyboard handling. Queue, rubric and drawer have no document-level horizontal overflow, the tier menu fits, and the rubric screen is fine apart from the shared control sizes. Not captured: the card Add handle form, multi-message thread rows, delete and purge confirms. Keyboard effects are inferred from code.

Note: the probe reports 14px inputs, but globals.css:258 forces 16px on coarse pointers. No zoom finding is raised; check that the capture emulation matches `pointer: coarse`.

## comms-1 [high] overflow - /comms/people

A long email handle chip does not shrink or truncate. It pushes the whole page sideways, and the button that removes that handle is off-screen.

- Evidence: shots/comms/07-people.png and 07-people.json: mainOverflowPx=93; chip li w=450 (x 33-483), its remove X at x=454. frontend/components/comms/settings.styles.ts:31-32 HANDLE_CHIP (inline-flex, no max-w/min-w-0); frontend/components/comms/handle-list.tsx:156 bare <span>{handle.handle}</span>.
- Fix: HANDLE_CHIP: add "max-w-full min-w-0". handle-list.tsx:156: <span className="min-w-0 truncate" title={handle.handle}>. Give the chip IconButton "shrink-0". Defence in depth: main in components/shell/app-shell.tsx:110 could take overflow-x-clip (coordinate with the shell owner).
- Shared pattern: truncating chip (min-w-0 max-w-full + truncate label + shrink-0 action)

## comms-2 [high] overflow - /comms/people: inline "Add handle" form, and New person dialog handle row

The handle input keeps its intrinsic width (about 209px). In the dialog, the row overflows: the remove X is squashed to 14px and hangs past the dialog padding. In the card's Add handle form (not captured; derived from code and measured widths) Email/Phone + input + Add + Cancel need about 450px in a 324px card, so Cancel/Add go off-screen.

- Evidence: shots/comms/08-people-new-person.png/json: input x=150 w=209, "Remove handle 1" x=367 w=14 h=24, ending x=381 vs content edge 365. frontend/components/comms/handle-list.tsx:95-117 (draft row, TextField "flex-1" with no min-w-0) and :224-262 (AddHandleField form "flex items-center gap-2", no wrap).
- Fix: handle-list.tsx:101 and :233: className="min-w-0 flex-1". :109 IconButton className="shrink-0". :224 form "flex flex-wrap items-center gap-2" with the TextField "touch:order-first touch:basis-full", so toggles and Add/Cancel sit on their own line. Add "min-w-0" to the TextField atom base so no flex row can repeat this.
- Shared pattern: frontend/components/atoms/text-field.tsx

## comms-3 [medium] tap-target - All comms screens (verbs, dialogs, People, Examples, Rubric)

Almost every action is 26-36px tall on a phone: row verbs (Open in Mail, Make an Inbox item, Not replying, Change tier, Re-run, Add sender), New person, Add handle, Cancel/Submit, Prune, Revert, the tier menu items, priority options, Email/Phone and Purge-mode toggles, and text inputs (30px).

- Evidence: shots/comms/02-queue-row-expanded.json: six verbs h=32, wrapped rows 8px apart. 03-tier-menu.json: items 118x32, contiguous. 10-examples.json: mode toggles h=26 with 4px gaps, date input h=30, Prune 59x32. 08 json: Email/Phone 53x26 and 60x26, inputs h=30. 04 json: priority options h=36.
- Fix: Fix in the atoms with the touch: variant so desktop density is unchanged: button.tsx sizes default/sm/icon add "touch:h-11" (icon also touch:w-11); toggle-button.tsx add "touch:min-h-11"; option-button.tsx add "touch:min-h-11"; text-field.tsx add "touch:min-h-11"; dropdown-menu.tsx dropdownMenuItemVariants (and checkbox/sub-trigger) add "touch:min-h-11". In purge-panel.tsx:123 use "gap-2".
- Shared pattern: frontend/components/atoms/button.tsx, toggle-button.tsx, option-button.tsx, text-field.tsx, dropdown-menu.tsx

## comms-4 [medium] tap-target - /comms/people

Destructive and edit controls on a person card are tiny and close together. The handle X is 20px and deletes the handle immediately with no confirm or undo. The trash is 24px, 8px from the priority chip (22px tall). Name and note edit triggers are 20px tall, as is the account picker chip in Purge.

- Evidence: shots/comms/07-people.json: handle X 20x20; trash 24x24 at x=333; priority 44x22 ending x=325; name button 240x20; note button 324x20. frontend/components/comms/handle-list.tsx:157-166; frontend/components/comms/person-card.tsx:64-103; lib/stores/comms-settings-store.tsx:317 removeHandle (optimistic, no undo); atoms/editable-text-field.tsx:64-68; atoms/badge.tsx:80.
- Fix: icon-button.tsx: add "touch:h-11 touch:w-11" for md, and an invisible expanded hit area for sm ("relative touch:before:absolute touch:before:-inset-3", as habits.styles.ts CELL_HIT_AREA does) so chips keep their size; give chips "touch:py-2" and the ul "touch:gap-2". badge.tsx asButton and editable-text-field.tsx / inline-edit-trigger.tsx: "touch:min-h-11". For handle removal add an undo toast (or confirm) in the store action.
- Shared pattern: frontend/components/atoms/icon-button.tsx (touch hit-area)

## comms-5 [medium] tap-target - /comms queue

The only way to open the FYI shelf is a 16px-tall line of 12px faded text. That shelf is the only recovery path for a wrongly shelved message.

- Evidence: shots/comms/01-queue.json: FYI button 293x16 (also 05). frontend/components/atoms/disclosure-toggle.tsx:17-23 inline variant; frontend/components/comms/fyi-shelf.tsx:63-91.
- Fix: disclosure-toggle.tsx inline variant: add "touch:min-h-11". fyi-shelf.tsx:72 change to "gap-1.5 self-stretch text-left". Also covers "Previous versions" in rubric-history.tsx:43.
- Shared pattern: frontend/components/atoms/disclosure-toggle.tsx

## comms-6 [medium] modal - New person, Add sender, Remove person and Purge dialogs

FormDialog is centred on the layout viewport with no max height, no internal scroll and no side margin. With the iOS keyboard up, the lower half (handles, Add person / Add to people) sits under it. A dialog with many handles would grow past the screen with no way to reach the ends. Keyboard behaviour is inferred from code; the capture cannot show a keyboard.

- Evidence: shots/comms/08-people-new-person-fold.png: dialog spans y 134-710 and x 0-390; submit at y=654-686. 04-add-sender-dialog-fold.png: submit at y=579-611. A 390x844 iOS keyboard leaves roughly the top 500px. frontend/components/atoms/dialog.tsx:54-75 dialogContentVariants, :111-132 FormDialog.
- Fix: In dialog.tsx dialogContentVariants add "w-[calc(100%-1.5rem)] max-h-[calc(100dvh-1.5rem)] overflow-y-auto". Better: on MOBILE_QUERY have FormDialog place itself with useVisualViewport (as BottomSheetDialog already does) so it stays above the keyboard and scrolls internally.
- Shared pattern: frontend/components/atoms/dialog.tsx FormDialog (reuse BottomSheetDialog / useVisualViewport)

## comms-7 [medium] keyboard - Add sender dialog

The dialog focuses the Name field as it opens, although the name is usually prefilled. On a phone this can raise the keyboard before the user has chosen a priority, covering the submit button (not reproduced; keyboards do not render in capture).

- Evidence: shots/comms/04-add-sender-dialog-fold.png shows the prefilled field focused with a ring. frontend/components/comms/add-sender-dialog.tsx:62-64 and :181-184.
- Fix: Focus only when not touch: useMediaQuery(TOUCH_QUERY) false, or name === "" . Otherwise focus the dialog content, the convention BottomSheetDialog documents.
- Shared pattern: no auto-focus of fields on touch

## comms-8 [medium] keyboard - New person dialog, Add handle form, Purge

Handle fields are type="text" for both email and phone, with no inputMode, autocapitalize/autocorrect off or enterKeyHint. iOS will capitalise and autocorrect an address, and shows a letter keyboard for phone numbers. A mistyped handle silently stops matching senders.

- Evidence: frontend/components/comms/handle-list.tsx:99-108 and :231-243; frontend/components/comms/person-dialog.tsx:125-132, :157-164; frontend/components/comms/purge-panel.tsx:171-179 (message id).
- Fix: Handle TextFields: type={kind === "email" ? "email" : "tel"}, autoCapitalize="none", autoCorrect="off", spellCheck={false}, autoComplete="off", enterKeyHint="done". Name: autoCapitalize="words", autoComplete="off", enterKeyHint="next". Message id: autoCapitalize="none", autoCorrect="off".
- Shared pattern: a small HandleInput used by both handle editors

## comms-9 [medium] typography - /comms queue

A long unbroken sender name is cut mid-character with no ellipsis and runs past the card edge. The same unguarded classes apply to the expanded subject, sender address, body and reason (body would scroll sideways inside its box).

- Evidence: shots/comms/01-queue.png: "supercalifragilisticexpialidocious_configur" cut at x=361. 01-queue.json clippedText scrollWidth 802 vs clientWidth 332. frontend/components/comms/message-row.styles.ts:43 rowSenderClass, :67-70 detailBodyClass; frontend/components/comms/message-detail.tsx:64-70; frontend/components/comms/message-row.tsx:165 and conversation-row.tsx:105 flex rows.
- Fix: rowSenderClass: "min-w-0 max-w-full truncate font-medium text-foreground". Add "[overflow-wrap:anywhere]" to detailClass in message-row.styles.ts:64 (it inherits to subject, address, body and reason). Update the style unit test if it pins the strings.
- Shared pattern: row title: min-w-0 max-w-full truncate

## comms-10 [medium] density - /comms queue

On a phone the masthead and health text take about 45% of the screen before the first item. The ask line, the point of each row, is then truncated to about 48 characters.

- Evidence: shots/comms/01-queue-fold.png: ASAP section starts at y=382 of 844; "Needs the Q3 invoice approved before the 5pm bil..." truncated. frontend/components/comms/comms-header.tsx:139-156 and :158-173; frontend/components/atoms/view-heading.tsx:53-55; frontend/components/comms/message-row.styles.ts:52 rowAskClass.
- Fix: view-heading.tsx: description "touch:hidden" or a smaller phone treatment (affects all modules; coordinate). comms-header.tsx: clamp each health sentence with a tap-to-expand on touch, and use "items-end touch:items-start" at :142 so "Last ping" stops floating right under left-aligned dots. rowAskClass: replace "truncate" with "truncate touch:whitespace-normal touch:line-clamp-2".
- Shared pattern: frontend/components/atoms/view-heading.tsx (compact phone masthead)

## comms-11 [medium] navigation - /comms queue, expanded row

After tapping a row, every action lands below the fold, so the primary verbs need a scroll. They also wrap into a ragged four rows of mixed outline and ghost buttons.

- Evidence: shots/comms/02-queue-row-expanded-fold.png shows no verbs; 02 json: verbs at y=855-1011. frontend/components/comms/row-verbs.tsx:86-163; frontend/components/comms/message-detail.tsx:60-126.
- Fix: On touch, lay the four primary verbs out as a grid ("touch:grid touch:grid-cols-2" on row-verbs.tsx:88, with Button asChild/TierMenu filling the cell) and place RowVerbs above the body excerpt (or clamp the excerpt to max-h-32 touch) in message-detail.tsx.
- Shared pattern: 2-column action grid for row verbs on touch

## comms-12 [low] hover-only - /comms/people

The note edit pencil only appears on hover, so on touch a filled note (and the name) reads as static text. The disabled "Open in ..." reason lives only in a title attribute, which touch cannot show.

- Evidence: shots/comms/07-people.png: "Finance lead." with no affordance. frontend/components/atoms/inline-note-field.tsx:96-99 (opacity-0 group-hover); frontend/components/comms/row-verbs.tsx:92-96 (title={link.unavailable}).
- Fix: inline-note-field.tsx:98: add "touch:opacity-100". row-verbs.tsx: render link.unavailable as a small muted line under the disabled button on touch.
- Shared pattern: frontend/components/atoms/inline-note-field.tsx

## comms-13 [low] density - /comms/examples and /comms/people headers

Example cards put sender, account and subject on one truncated line, so the subject is lost on a phone. The People heading does not wrap, so the New person button squeezes the description into four narrow lines.

- Evidence: shots/comms/10-examples.png: "Marcus Okonkwo · personal · Intro req..."; 07-people.png: description wraps to 4 lines beside the button. frontend/components/comms/example-card.tsx:39-45; frontend/components/comms/comms-people-view.tsx:42.
- Fix: example-card.tsx:39: "truncate touch:whitespace-normal touch:line-clamp-3 touch:[overflow-wrap:anywhere]". comms-people-view.tsx:42: "flex flex-wrap items-center justify-between gap-3" (the queue header already wraps).
- Shared pattern: view header row with wrapping action

## comms-14 [low] other - Add sender vs New person dialogs

The same "add a person" form looks and reads differently in its two places: caption style, name field height (38px vs 30px), priority hint wording, and aria-pressed buttons vs a radiogroup.

- Evidence: shots/comms/04-add-sender-dialog-fold.png vs 08-people-new-person-fold.png. frontend/components/comms/add-sender-dialog.tsx:31-35, :108-146 vs person-dialog.tsx:100-153 and settings-format PRIORITY_MEANING.
- Fix: Extract PersonFields (name + priority radiogroup using PRIORITY_MEANING and FieldLabel) and use it in both dialogs.
- Shared pattern: shared PersonFields

## comms-15 [low] tap-target - Drawer and header (shell-owned, likely also reported by the shell auditor)

The module switcher segments are 35x28 with 2px gaps, the drawer links 36px, and the header icon buttons 32px.

- Evidence: shots/comms/11-drawer.json: segments 34.6x28; nav links 207x36; 01 json: header buttons 32x32. lib/ui/nav-link-class.ts:6.
- Fix: nav-link-class.ts add "touch:min-h-11"; the switcher and header buttons get touch:h-11 in their shell components.
- Shared pattern: lib/ui/nav-link-class.ts
