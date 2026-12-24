---
branch: alf-362/replay-250-b-r1
---

# ALF-250 — Backlog chevrons no longer snap back or stall

*2026-12-24T19:42:44.858Z*

**The bug.** Nudging a story down the Backlog with the single chevrons made it jump back up, slide down again, and eventually stop moving. The Backlog re-ranks a story the instant you click and syncs to the server afterwards, but two kinds of server data then arrived that were true *for an earlier click* and overwrote the newer local rank: (1) the answer to each earlier swap of a rapid burst, and (2) the realtime echo of the tab's own writes — which replays every UPDATE `swap_code_priority` makes, including the one that parks the story one rank above the whole list. Each overwrite could also leave two stories on the same rank for a moment; a chevron click in that window swapped two equal ranks, i.e. did nothing on screen while the server swapped real ranks behind it.

**The fix.** `lib/code/rank-sync.ts` keeps a *hold* on each story with a local re-rank still unanswered, and counts the realtime *echoes* each of the tab's own rank writes owes. The store (`code-store.tsx`) keeps the local rank while a hold is open and drops the rank from an owed echo. Ranks written by anything else (another tab, the Worker, a respace) still apply.

**The journey below.** It runs in the real app at `/code/backlog` through the Playwright mock harness: four stories, three quick Down clicks on ALF-238, a reorder endpoint that runs the swap the way the RPC does at 500 ms per call, and the realtime socket stub replaying every UPDATE afterwards. The order logged at each moment, **before the fix**:

| Moment | Backlog order, top to bottom |
|---|---|
| loaded | ALF-238 · ALF-240 · ALF-241 · ALF-192 |
| 3 rapid Down clicks (optimistic) | ALF-240 · ALF-241 · ALF-192 · ALF-238 |
| server answered swap 1 of 3 | ALF-240 · ALF-238 · ALF-241 · ALF-192 |
| server answered swap 2 of 3 | ALF-240 · ALF-241 · ALF-238 · ALF-192 |
| server answered swap 3 of 3 | ALF-240 · ALF-241 · ALF-192 · ALF-238 |
| echo arrives (ALF-238 parked above the list) | ALF-238 · ALF-240 · ALF-241 · ALF-192 |
| all echoes delivered | ALF-240 · ALF-241 · ALF-192 · ALF-238 |

**After the fix** (same script, same timings):

| Moment | Backlog order, top to bottom |
|---|---|
| loaded | ALF-238 · ALF-240 · ALF-241 · ALF-192 |
| 3 rapid Down clicks (optimistic) | ALF-240 · ALF-241 · ALF-192 · ALF-238 |
| server answered swap 1 of 3 | ALF-240 · ALF-241 · ALF-192 · ALF-238 |
| server answered swap 2 of 3 | ALF-240 · ALF-241 · ALF-192 · ALF-238 |
| server answered swap 3 of 3 | ALF-240 · ALF-241 · ALF-192 · ALF-238 |
| echo arrives (ALF-238 parked above the list) | ALF-240 · ALF-241 · ALF-192 · ALF-238 |
| all echoes delivered | ALF-240 · ALF-241 · ALF-192 · ALF-238 |

Before the fix, the first answer pulled ALF-238 back to second place, the next answer slid it down, and the echo flashed it to the top. After the fix it stays where it was clicked the whole time.

Before the fix, right after the server answered the first of the three swaps: ALF-238 has snapped back up to second place.

![](priority-swap-image-1.png)

Before the fix, as the realtime echo arrives: the parked rank sends ALF-238 to the top. The rows are caught mid-animation.

![](priority-swap-image-2.png)

After the fix, at the same two moments: ALF-238 stays at the bottom, where the three clicks put it.

![](priority-swap-image-3.png)

![](priority-swap-image-4.png)
