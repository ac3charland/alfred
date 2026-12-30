---
branch: claude/loving-keller-hzxpf5
---

# Claude Code launches no longer copy the prompt to the clipboard

*2026-12-30T23:33:01.673Z*

The Claude mobile app now reads the launch link's query params, so story and epic launches just open the link. The rows below are the plan agreed for ALF-393 (no spec).

## Coverage

| Criterion | Shown by |
| --- | --- |
| A story launch shows no "copied" toast | [Story launch](#story-launch) |
| An epic launch shows no "copied" toast | [Epic launch](#epic-launch) |
| Neither launch writes to the clipboard | Not shown: nothing on screen differs beyond the toast; pinned by the "leaves the clipboard alone" tests in `code-store.test.tsx` |
| The Claude mobile app prefills the prompt from the link | Not shown: needs the app on a phone; the link itself is unchanged and pinned by `code-links.spec.ts` |

## Story launch

Before:

![](no-clipboard-launch-image-1.png)

After:

![](no-clipboard-launch-image-2.png)

## Epic launch

Before:

![](no-clipboard-launch-image-3.png)

After:

![](no-clipboard-launch-image-4.png)
