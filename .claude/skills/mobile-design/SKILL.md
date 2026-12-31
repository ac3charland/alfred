---
name: mobile-design
description: >
  Documents the frontend's mobile design and UX conventions: phone and touch layout, 44px tap
  targets (the `tap-target` utility, `touch:min-h-11`), the `touch:` variant versus `md:`,
  bottom sheets and the on-screen keyboard, menus and popovers that fit the screen, safe areas,
  horizontal overflow, hover-only affordances, and the phone invariants e2e spec. Use when adding
  or restyling a control, row, form, dialog, menu or page, or auditing one. Trigger on: "mobile", "phone", "touch", "tap target", "too small to tap",
  "responsive", "bottom sheet", "keyboard covers", "safe area", "notch", "scrolls sideways",
  "overflows on mobile", "hover on touch", "mobile-invariants", "audit the mobile UX".
---

# Mobile design

A phone fix belongs in the shared layer. Every past round of phone bugs was a call site patching
what an atom should have owned, and the next screen shipped the same bug. Before you add a `touch:`
or `md:` class to a component, check the table below: the atom probably already does it, and if it
doesn't, the atom is where the fix goes.

## Contents

- [Two conditions, two jobs](#two-conditions-two-jobs)
- [What the shared layer already does](#what-the-shared-layer-already-does)
- [Rules for a call site](#rules-for-a-call-site)
- [Testing](#testing)
- [Auditing a screen](#auditing-a-screen)
- **references/**
  - [best-practices.md](./references/best-practices.md): the general rules and their sources

## Two conditions, two jobs

| Question | Use | Defined in |
| --- | --- | --- |
| Is a finger the pointer? Sizing, spacing between targets, showing what hover would reveal, sheet-versus-popover | `touch:` in classes, `TOUCH_QUERY` in JS | `@custom-variant touch` in `app/globals.css`; `lib/hooks/use-media-query.ts` |
| Is the screen narrow? Columns, the nav drawer, what stacks | `md:` / `max-md:`, `MOBILE_QUERY` in JS | Tailwind; same hook file |

`touch:` is true below 48rem **or** on any coarse pointer, so a tablet and a landscape phone get the
atoms' touch sizing with the desktop layout. Sizing a target with `md:` leaves it 24px on an iPad.
The invariants spec measures at phone width only, so check a tablet by hand when a row's layout
changes at `md`.

Gate phone sizing behind `touch:` so desktop renders the same pixels and its image baselines
stay put.

## What the shared layer already does

| Concern | Owner | What you get |
| --- | --- | --- |
| Text buttons, inputs, chips, toggles, menu rows | `Button`, `Input`, `TextField`, `Chip`, `Badge` (button form), `ToggleButton`, `OptionButton`, `CardChip`, dropdown rows | `touch:min-h-11`: a real 44px box |
| Small icon controls | `IconButton`, `CheckboxButton`, `CloseButton`, or the `tap-target` utility on your own element | The box stays dense; a centred `::before` grows the hit area to 44px |
| Labelled checkbox | `CheckboxField` | The whole row toggles |
| Pressed feedback | the button atoms | `active:opacity-80` |
| Form in a modal | `FormDialog` | A bottom sheet on a phone, resting on the bottom edge by CSS and lifted by `visualViewport` only while a field in it has focus (`useIsTyping`), so the keyboard never covers its actions; scrolls when taller than the screen; adds a close button on touch when the content draws none |
| Other modals | `BottomSheetDialog`, `SheetDialog` + `SheetFooter`, `FullScreenDialog` | See `frontend-architecture` for which to pick |
| Menus and popovers | `DropdownMenuContent`, `PopoverContent` | 8px collision padding, capped to the room beside the trigger and to the viewport width, scroll inside; string labels truncate |
| Picking from a list on touch | `PickerChip`'s `sheetTitle`, or `useSheetTrigger` + `PickerSheet` + `SheetOptionList` (`components/atoms/picker-sheet`) | A bottom sheet where a mouse gets a popover or submenu |
| Outside-press dismiss | `useOutsidePress` (`lib/hooks`), used by `useDismiss` and `InlineEditField` | A mouse dismisses on `pointerdown`, a finger only on a completed tap, so starting a scroll never cancels an edit. A modal's `DialogOverlay` has no role: give it `data-floating-layer`, or tapping it also dismisses what's underneath |
| Growing textarea | `useAutosizeTextarea` (`lib/hooks`) | Height follows content |
| Notch and home indicator | `viewport` export in `app/layout.tsx` (`viewportFit: 'cover'`), shell header, drawer, sheets, toast viewport | Each edge-touching surface pads itself with `env(safe-area-inset-*)` |
| Sideways pan | `<main>` in the shell | `min-w-0 overflow-x-clip` as the last line of defence |
| 16px inputs (no iOS focus zoom) | coarse-pointer rule in `globals.css` | Automatic |

## Rules for a call site

- **Two `tap-target` controls side by side need `touch:gap-*` (or margin) so their 44px areas
  don't overlap.** The utility grows the hit area past the box; it reserves no space.
- **`tap-target` does nothing on an element with `overflow-hidden`**, which clips the `::before`.
  Give that element real size.
- **User text never widens the page.** In a flex row the text child takes `min-w-0` plus `truncate`
  for a label or `[overflow-wrap:anywhere]` for prose; a URL or an unbroken token otherwise pushes
  the row past the viewport.
- **Nothing is reachable only by hover.** A control revealed by `group-hover:opacity-100` also takes
  `touch:opacity-100`. A `title=` tooltip is invisible on a phone: put what it says on screen, or
  accept that touch users don't get it.
- **A row of actions that can't fit at 44px collapses into one menu on touch** rather than
  shrinking. The backlog row's up, down and move buttons become a single Reorder menu.
- **A new edge-touching fixed surface pads itself with the safe-area inset.** Nothing else will.
- **Give inputs their keyboard**: `inputMode`, `enterKeyHint`, `autoComplete`, `autoCapitalize`.
  A whole number is `numeric`; a fraction is `decimal`, since the iOS numeric pad has no point.
- **A keyboard-shortcut hint chip hides on `touch:`.**
- **A control that folds away content above itself scrolls back into view**, or iOS Safari, with no
  scroll anchoring, strands the user below it. Chromium's anchoring and scroll clamping hide this
  from a spec: set `overflow-anchor: none` and seed plenty of content underneath.
- **`TOUCH_QUERY` is false until hydration**, on a phone too. A branch that changes a control's
  place in the tree replaces its DOM node then; change its props instead. Plain `installTouch`
  can't see this: use `installSwitchableTouch`.

## Testing

- **jsdom pins the classes; only a layout engine knows what a thumb can hit.**
  `e2e/mobile-invariants.spec.ts` walks every route at 390x844 with touch and asserts no sideways
  pan, nothing past the right edge, every control at least 44px, and overlays on screen. **Add a
  new route or overlay to it.** Its `ALLOWED` list holds each exception with its reason; an entry
  there is a design decision, never a way to turn the spec green.
- The measurements are in `e2e/support/mobile-probe.ts` (`sidewaysPan`, `pastRightEdge`,
  `smallHitTargets`), and a long-text seed per module in `e2e/support/mobile-seed.ts`. The seed
  matters: short fixture text hides every overflow bug.
- The probe measures each hit area's size, not whether neighbours overlap.
- **Prove a sheet or dialog scrolls with a real swipe** (`swipeUp` in `e2e/support/touch.ts`).
  `scrollIntoViewIfNeeded`, setting `scrollTop`, `mouse.wheel` and `.tap()`'s own auto-scroll all
  move a list no finger can.
- **`setViewportSize` can't stand in for a wrong viewport reading**: it moves `innerHeight`, `dvh`
  and `visualViewport` together. Stub `VisualViewport.prototype.height` to make them disagree.
- **Tap a button while the keyboard is up**, with `fakeIosKeyboard` (`e2e/support/keyboard.ts`):
  filling a field and checking the sheet's position misses a button that moves mid-tap.
- A unit test that needs the touch layout stubs `matchMedia` to answer `TOUCH_QUERY`.
- Shoot phone screenshots with `isMobile: true, hasTouch: true`; a narrow desktop window doesn't
  match `(pointer: coarse)`.

## Auditing a screen

1. Seed it with long, realistic text and capture it at 390x844 with touch, plus each overlay open.
2. Run the probe functions against it and read the offenders.
3. Force what plain emulation leaves at zero, through a CDP session: safe-area insets with
   `Emulation.setSafeAreaInsetsOverride`, and a real swipe with `Input.dispatchTouchEvent`.
4. Check on a real phone what nothing emulates: the keyboard over a focused field, focus zoom and
   the installed app. See
   [best-practices.md](./references/best-practices.md#what-emulation-cant-show).
5. Fix in the atom when the offender is an atom, and add the route to the invariants spec.
