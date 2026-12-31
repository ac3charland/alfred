# Mobile web best practices, with sources

The general rules behind the conventions in [`../SKILL.md`](../SKILL.md), for a touch-first web app
that is also installed to the iOS home screen. Read this when a case isn't covered there, or to
check a convention against its source before changing it.

## Contents

- [Where sources disagree](#where-sources-disagree)
- [Touch targets](#touch-targets)
- [Layout and reflow](#layout-and-reflow)
- [Viewport, safe areas and keyboard](#viewport-safe-areas-and-keyboard)
- [Navigation and reach](#navigation-and-reach)
- [Overlays](#overlays)
- [Forms](#forms)
- [Gestures, drag and scroll](#gestures-drag-and-scroll)
- [Hover and pointer](#hover-and-pointer)
- [Type, feedback and motion](#type-feedback-and-motion)
- [Standalone](#standalone)
- [What emulation can't show](#what-emulation-cant-show)

## Where sources disagree

| Topic | Positions | We use |
| --- | --- | --- |
| Target size | WCAG 2.2 AA (2.5.8) 24×24 CSS px; Apple HIG 44×44 pt; WCAG AAA (2.5.5) 44×44; Material 48×48 dp | **44×44 CSS px**, 24 as the floor for anything exempted |
| Bottom placement | Thumb-zone writing favours the bottom edge; NN/g finds the middle of the screen easiest and the reach case for bottom sheets overstated | Sheets for context and keyboard safety, not for reach alone |
| Hidden navigation | NN/g advises against a hamburger for primary destinations; Material and HIG want 3–5 visible tabs | A drawer: one user, many folders and projects, more destinations than a tab bar holds |
| Drag `touch-action` | dnd-kit says `none` for the pointer sensor and `manipulation` for the touch sensor | Whole-row drag on a 250ms hold (`dnd-kit` skill) |

## Touch targets

1. Every tappable area is at least 44×44 CSS px, and neighbouring targets don't overlap.
   [Apple design tips](https://developer.apple.com/design/tips),
   [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
2. Nothing ships under 24×24 unless a 24px circle centred on it touches no other target (the AA
   floor). Inline links in a sentence are exempt.
3. Grow the hit area, not the glyph: padding or a positioned pseudo-element keeps a dense row dense.
   [Android accessibility help](https://support.google.com/accessibility/android/answer/7101858)

## Layout and reflow

4. A screen lays out at 320 CSS px with no sideways page scroll; content that is two-dimensional by
   nature (a table, code, a board) scrolls inside its own box.
   [WCAG 1.4.10](https://www.w3.org/WAI/WCAG21/Understanding/reflow.html)
5. Text survives 200% size: rem units, containers that grow, no fixed heights around text.
   [WCAG 1.4.4](https://www.w3.org/TR/WCAG22/#resize-text)

## Viewport, safe areas and keyboard

6. `env(safe-area-inset-*)` is 0 until the viewport meta carries `viewport-fit=cover`.
   [Next `viewport`](https://nextjs.org/docs/app/api-reference/functions/generate-viewport)
7. With `cover` on, every edge-touching bar and sheet pads itself with the matching inset,
   left and right included for landscape.
   [MDN `env()`](https://developer.mozilla.org/en-US/docs/Web/CSS/env)
8. Size to `dvh`, never `vh`: `vh` is the largest viewport, so the bottom of a `100vh` box sits
   under the browser's toolbar. [web.dev viewport units](https://web.dev/blog/viewport-units)
9. No viewport unit shrinks for the on-screen keyboard on iOS, and `interactive-widget` is
   Chromium-only. [WebKit 259770](https://bugs.webkit.org/show_bug.cgi?id=259770)
10. Anything that must stay above the keyboard is placed from `window.visualViewport`
    (`height`, `offsetTop`, its `resize` and `scroll` events), but only while a text field in it
    has focus: `position: fixed; bottom: 0` sits behind the keyboard. At rest place it with CSS,
    since iOS can misreport the reading and that moves the surface off screen. Don't drop it the
    moment the field blurs: a tap on a button blurs first, then clicks where the button was. [WebKit 230225](https://bugs.webkit.org/show_bug.cgi?id=230225)
11. A sticky bar needs a matching `scroll-padding` on its scroller, or a focused field lands under it.
    [MDN `scroll-padding`](https://developer.mozilla.org/en-US/docs/Web/CSS/scroll-padding)

## Navigation and reach

12. The one primary action of a screen is low and easy to reach; rare ones go in an overflow menu.
    [Material FAB](https://m3.material.io/components/floating-action-button/guidelines)
13. A standalone app has no browser chrome: every sheet and detail view carries its own visible way
    back. [NN/g bottom sheets](https://www.nngroup.com/articles/bottom-sheet/)

## Overlays

14. A bottom sheet for a short contextual task, a full page for a long or multi-step one; never a
    sheet on a sheet. [NN/g bottom sheets](https://www.nngroup.com/articles/bottom-sheet/)
15. Every sheet has a visible Close as well as its scrim.
16. Typed input survives a stray scrim tap or scroll.
    [NN/g accidental dismissal](https://www.nngroup.com/articles/accidental-overlay-dismissal/)
17. An overlay is capped to the space available and scrolls inside itself
    (`--radix-*-content-available-height`, `overscroll-behavior: contain`), with `collisionPadding`
    off the screen edge. [Radix Popover](https://www.radix-ui.com/primitives/docs/components/popover)
18. Autofocus on open raises the keyboard over the dialog; keep it only where typing is the task.
    [Radix Dialog `onOpenAutoFocus`](https://www.radix-ui.com/primitives/docs/components/dialog)
19. A tooltip is not a place for information: touch has no hover and Radix ignores touch on a
    tooltip trigger. [NN/g tooltips](https://www.nngroup.com/articles/tooltip-guidelines/)

## Forms

20. Form controls are at least 16px on touch, or iOS zooms on focus and stays zoomed.
    [CSS-Tricks](https://css-tricks.com/16px-or-larger-text-prevents-ios-form-zoom/)
21. Never stop that zoom with `maximum-scale=1` or `user-scalable=no`: it also blocks the user's own
    zoom.
22. Each field declares `type`, `inputmode`, `autocomplete`, `autocapitalize` and an `enterkeyhint`
    that matches what Enter does. [web.dev forms](https://web.dev/learn/forms/attributes)

## Gestures, drag and scroll

23. Every drag has a tap alternative ("Move up", "Move to…").
    [WCAG 2.5.7](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html)
24. Swipe and long-press are shortcuts to something also visible in the UI.
    [NN/g contextual menus](https://www.nngroup.com/articles/contextual-menus/)
25. `overscroll-behavior: contain` on sheets and inner scrollers stops the page scrolling behind
    them. [Chrome overscroll-behavior](https://developer.chrome.com/blog/overscroll-behavior)
26. Horizontal swipes stay clear of the screen edges, which belong to the system back gesture.

## Hover and pointer

27. Nothing is revealed only on hover.
28. Tailwind v4's `hover:` applies only under `(hover: hover)`, so a touch user gets no hover style
    at all; `active:` is the pressed feedback.
    [Tailwind upgrade guide](https://tailwindcss.com/docs/upgrade-guide)
29. Size by pointer, not by width: a tablet or a phone on its side is wide and still touch.

## Type, feedback and motion

30. Body and row text at 16–17px, meta text never under 11px.
    [HIG typography](https://developer.apple.com/design/human-interface-guidelines/typography)
31. A tap shows a pressed state or its optimistic result within about 100ms.
32. Under `prefers-reduced-motion`, slides and zooms become fades or cuts (`motion` skill).
33. A toast sits clear of bottom bars and inside the screen edges.
    [Material snackbar](https://m3.material.io/components/snackbar/guidelines)

## Standalone

34. `metadata.appleWebApp.capable` opts into full-screen chrome; the status-bar style interacts with
    `viewport-fit` and is read when the icon is added, so changing it means re-adding the icon.
35. The installed app shares no storage with Safari: sign-in and empty state happen inside it.

## What emulation can't show

Playwright's phone emulation gets layout, touch events and the `touch:` variant right. Safe-area
insets read as zero until a CDP session sets them (`Emulation.setSafeAreaInsetsOverride`), and a
scroll gesture needs `Input.dispatchTouchEvent`. Nothing reproduces the on-screen keyboard, focus
zoom, rubber-band overscroll or standalone mode. A change that leans on one of those needs a look
on a real iPhone, from the home screen icon and in an in-app browser.
