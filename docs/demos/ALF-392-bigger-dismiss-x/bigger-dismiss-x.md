---
branch: claude/zealous-meitner-ggwvz8
---

# Bigger dismiss × on touch (ALF-392)

*2026-12-30T23:19:07.301Z*

On a phone, the × that closes a code ticket was too small to see comfortably. Its 44px tap box was already right, so only the glyph grows (`touch:text-2xl` → `touch:text-4xl`, in `CloseButton`'s `dialog` variant). Criteria come from the agreed plan.

## Coverage

| Criterion | Shown by |
| --- | --- |
| The × on an open ticket is bigger on a phone | [Story sheet](#story-sheet) |
| The tap box and header layout don't change | [Story sheet](#story-sheet) |
| Added · every other dialog's × grows too, since the fix is in the atom | [Other surfaces](#other-surfaces) |
| Desktop is unchanged | Not shown: nothing differs; the desktop Storybook baselines did not move; pinned by the `close-button.test.tsx` case "dialog variant gives a ≥44px tap target on touch and the dense box elsewhere" |

## Story sheet

The header's right end, enlarged, at 390px. The teal ring is the button's own box, the same size in both.

![](bigger-dismiss-x-image-1.png)

The whole sheet afterwards:

![](bigger-dismiss-x-image-2.png)

## Other surfaces

The document viewer's full-screen dialog on a phone, afterwards:

![](bigger-dismiss-x-image-3.png)
