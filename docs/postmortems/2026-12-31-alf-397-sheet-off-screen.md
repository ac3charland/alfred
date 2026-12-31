# Postmortem: bottom sheets opened off screen

**Status:** fixed 2026-12-31, awaiting a check on the reporter's iPhone · **Severity:** high: on the
affected browser every picker sheet and phone dialog dimmed the page and showed nothing ·
**Format:** blameless

## Summary

In an iOS in-app browser, picking an epic dimmed the page and no sheet appeared. The sheet was open,
above the top of the screen.

**Most likely root cause:** a bottom sheet's position was always computed from `window.visualViewport`, so it
could clear the on-screen keyboard. The reading was trusted with no keyboard up, when there is
nothing to clear and a wrong one can only move the sheet.

**Fix:** the reading is used only while a text field in the surface has focus (`useIsTyping`), and a
height under 50px counts as no reading. At rest, CSS places the sheet. After a
field is left the sheet holds still until the keyboard has gone, so a tap on its buttons lands.

**What isn't proven:** the phone's actual reading was never observed. The screenshot shows the
`fixed inset-0` overlay filling the page, so CSS layout was right and the computed position wrong, and
a reading of 0 reproduces it exactly. A painting bug in that browser would look the same and is not
ruled out. Nor does a wrong reading explain the timing: ALF-394 shows the sheet was visible on that
phone earlier the same day.

## Origin

- `347d8d32`, in [PR #478](https://github.com/ac3charland/alfred/pull/478) (ALF-370), added
  `BottomSheetDialog` with the always-on position. Its spec gave a focused field as the reason, and
  handled only a missing API.
- `4a6a1eff`, in [PR #526](https://github.com/ac3charland/alfred/pull/526) (ALF-387), spread it to every
  phone `FormDialog`.
- `f8a2cf7b`, in [PR #534](https://github.com/ac3charland/alfred/pull/534) (ALF-374), put the Epic
  picker in such a sheet.

The report dates it to [PR #538](https://github.com/ac3charland/alfred/pull/538) (ALF-394). No
mechanism was found: that change touches neither opening nor placement, and sheets open the same in
WebKit before and after it.

## Why it got through

- **Steering:** the `mobile-design` skill told authors to place such surfaces from `visualViewport`,
  without saying "only while the keyboard is up" or that the reading can be wrong.
- **Back-pressure:** tests covered an absent reading, never a wrong one, and one asserted the computed
  position at rest, so it pinned the defect. The e2e stand-in for a keyboard, `setViewportSize`, moves
  every measure together, so they could not disagree.
- **Review:** #420, #478, #526, #534 and #538 each noted that no iPhone check was done. Nothing
  followed that up while the pattern spread.

## Prevention

- **Applied, a gate:** `mobile-invariants.spec.ts` asserts that a picker sheet, a dialog and the story
  sheet rest on the bottom edge when 0px or 470px is reported visible. Both fail on the old code.
- **Applied:** `mobile-design` and its `best-practices.md` now limit `visualViewport` placement to a
  focused field, say how to test a wrong reading, and add an in-app browser to the device check.
- **Raised with the owner:** a way to close out "not checked on a real iPhone", which five PRs carried.
- **Applied, a gate:** the same spec taps Cancel, Create and Done with a simulated keyboard up. The first
  version of this fix dropped the sheet on blur and made those taps miss; review caught it.
- **Declined:** a lint rule on `useVisualViewport`. Only `dialog.tsx` uses it, and the gate tests the
  behaviour.
- **Declined:** a WebKit Playwright project for this bug. Sheets open normally there.
