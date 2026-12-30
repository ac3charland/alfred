---
branch: claude/exciting-feynman-ignh6j
---

# ALF-391: swimlanes show their top 3 on touch screens

*2026-12-30T23:24:22.530Z*

On a phone or tablet, each unfinished swimlane on a Code board now opens at its 3 highest-priority cards, with a button to show the rest. Each title below carries its priority within its lane (`#1` is highest).

There is no spec (skip-refinement): the rows are the plan agreed in the session.

## Coverage

| Criterion | Shown by |
| --- | --- |
| P1 · on touch, each unfinished lane shows only its 3 highest-priority cards | [Before](#before), [Capped](#capped) |
| P2 · "Show N more" shows the whole lane, "Show less" folds it back | [Capped](#capped), [Expanded](#expanded), [Folded](#folded) |
| P3 · a blocked card is never hidden, however low its priority | [Blocked card](#blocked-card) |
| P4 · the Done lane keeps its own latest-3 cap and reveal button | [Done lane](#done-lane) |
| P5 · "touch" means a narrow screen or a finger, so tablets are capped too | [Tablet](#tablet) |
| P6 · desktop is unchanged | [Desktop](#desktop) |
| Added · folding a long lane scrolls back to it rather than leaving it off screen | [Folded](#folded) |

## Before

A phone on `main`: all 5 Needs Refinement cards stack up, and the fifth is already off screen.

![](lane-cap-image-1.png)

## Capped

The same phone and data: 3 cards, then "Show 2 more". The header still counts 5.

![](lane-cap-image-2.png)

## Expanded

After tapping "Show 2 more": all 5 cards, then "Show less".

![](lane-cap-image-3.png)

## Blocked card

Ready for Dev holds 5 stories. The blocked one ranks last and stays on screen, so only #4 is behind "Show 1 more".

![](lane-cap-image-4.png)

## Done lane

Done still lists its latest completions first, with the button it already had.

![](lane-cap-image-5.png)

## Tablet

1180px wide with touch: In Refinement shows 3 of 4, and Needs Refinement stops at #3.

![](lane-cap-image-6.png)

## Desktop

1440px wide with a mouse: every card, no button.

![](lane-cap-image-7.png)

## Folded

A 14-card lane, expanded and then folded with "Show less", scroll anchoring off (as in iOS Safari). The 3 cards and the button are back on screen; before this was handled, the fold left the lane somewhere above the viewport.

![](lane-cap-image-8.png)
