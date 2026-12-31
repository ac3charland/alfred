# Postmortem: a finger couldn't scroll the picker sheets

**Status:** fixed 2026-12-31 · **Severity:** medium: on a phone, list entries below the fold of a
picker sheet couldn't be reached · **Format:** blameless

## Summary

The Epic sheet in the Inbox didn't scroll. Every sheet built on `PickerSheet` shared the defect: the
task row's Epic, Project, Folder, Repeat, Priority and Due date pickers.

**Root cause:** to keep a hold on the sheet from dragging the row behind it, `PickerSheet` stopped
`touchstart`. React delivers a portal's events at `body`, so stopping one there also hid it from
`document`, where the dialog's scroll lock records where a swipe starts. With no start point, the
lock read every swipe as a pull past the top of the list and cancelled it.

**Fix:** the sheet lets `touchstart` through, and `RowTouchSensor` refuses a touch from outside the
row's own DOM.

## Origin

`f8a2cf7b`, in [PR #534](https://github.com/ac3charland/alfred/pull/534) (ALF-374), which moved a
task's pickers into bottom sheets on touch. It did what its
[spec](../specs/archive/ALF-374.html) said: stop `touchstart` and `mousedown` in a wrapper around the
sheet. The same PR recorded that as a rule in the `dnd-kit` skill.

## Why it got through

- **Steering:** the spec weighed one listener that needs `touchstart`, the drag sensor, and missed
  the other, the scroll lock. The skill then taught the same line to every later overlay.
- **Back-pressure:** the checks looked like coverage and couldn't fail. The e2e "scrolls to the last
  epic" used `scrollIntoViewIfNeeded`, which scrolls by script. The unit test's "`onTouchStart` was
  not called" passed with or without the guard, because `user-event` fires no touch events.
- **Review:** the diff matched the spec. The reviewer noted the demo showed no scrolling, and that was
  answered with tests that couldn't fail for touch. The PR said list scrolling was not checked on a
  real iPhone; a swipe in emulated Chromium would have shown it.

## Prevention

- **Applied, a gate:** `mobile-pickers.spec.ts` swipes the Epic sheet with a real finger.
- **Applied, a gate:** three other phone specs stood in for a swipe the same way
  (`code-detail-modal-mobile`, `habits-mobile`, `mobile-search`). Each now swipes, through a shared
  `swipeUp` helper.
- **Applied:** the `dnd-kit` skill now says never to stop `touchstart`, and scopes its note on what a
  swipe scrolls.
- **Applied:** `mobile-design` asks for a real swipe as proof of scrolling; `react-testing-library`
  records that `user-event` fires no touch events.
- **Declined:** a lint rule on `onTouchStart`. It would also ban harmless listeners, and the sensor
  guard removes the reason to write the bad one.
- **Declined:** a lint rule on `scrollIntoViewIfNeeded` in e2e. It has honest uses, and it couldn't
  see `.tap()`'s own auto-scroll.
