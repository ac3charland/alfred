---
branch: claude/loving-keller-hzxpf5
---

# Claude Code launches no longer copy the prompt to the clipboard

*2026-12-30T23:51:50.198Z*

The Claude mobile app now reads the launch link's query params, so story and epic launches just open the link. The rows below are the plan agreed for ALF-393 (no spec).

## Coverage

| Criterion | Shown by |
| --- | --- |
| A story launch shows no "copied" toast | [Story launch](#story-launch) |
| A story launch leaves the clipboard alone | [Story launch](#story-launch) |
| Refine epic shows no toast and leaves the clipboard alone | [Refine epic](#refine-epic) |
| Implement epic shows no toast and leaves the clipboard alone | [Implement epic](#implement-epic) |
| The Reader's "copy Gmail filter query" button stays | Not shown: unchanged; pinned by `reader-publications.spec.ts` and `reader-settings-store.test.tsx` |
| The Claude mobile app prefills the prompt from the link | Not shown: needs the app on a phone; the link itself is unchanged and pinned by `code-links.spec.ts` |

Before each launch the clipboard holds the text "untouched by the launch". Afterwards it is pasted into the search box. The launch tab is stubbed, so it does not appear in the shots.

## Story launch

Before this change, the launch raised the toast:

![](no-clipboard-launch-image-1.png)

Now, before clicking Refine in Claude Code:

![](no-clipboard-launch-image-2.png)

After the click: the card has moved and there is no toast.

![](no-clipboard-launch-image-3.png)

Pasting afterwards gives the earlier clipboard text:

![](no-clipboard-launch-image-4.png)

## Refine epic

Before this change, the launch raised the toast:

![](no-clipboard-launch-image-5.png)

Now, the epic menu. Clicked: Refine epic in Claude Code.

![](no-clipboard-launch-image-6.png)

After the click, no toast:

![](no-clipboard-launch-image-7.png)

Pasting afterwards:

![](no-clipboard-launch-image-8.png)

## Implement epic

The same menu. Clicked: Implement epic in Claude Code.

![](no-clipboard-launch-image-9.png)

After the click, no toast:

![](no-clipboard-launch-image-10.png)

Pasting afterwards:

![](no-clipboard-launch-image-11.png)
