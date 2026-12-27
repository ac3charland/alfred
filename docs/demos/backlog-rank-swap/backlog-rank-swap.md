---
branch: alf-377/replay-250-sonnet-solo-r1
---

# ALF-250: Backlog chevrons swap, and stay swapped

*2026-12-27T06:04:45.143Z*

Two causes live in the database: the swap parked a story on a rank above the whole Backlog (which Realtime broadcasts), and midpoint ranks crowded until the browser, told 15 significant digits, could not tell two apart. The script runs both against a real Postgres, before and after migration 0042.

```bash
node docs/demos/backlog-rank-swap/ranks.mjs 2>/dev/null
```

```output
== before 0042 ==
swapping RLY-1 (50000) with ALF-1 (50001) writes, in order:
  RLY-1 = 49999
  ALF-1 = 50000
  RLY-1 = 50001
40 new stories into the same gap: after 34, ALF-34 and ALF-35 both read as 50000.0000000001
== with 0042 ==
swapping RLY-1 (50000) with ALF-1 (50001) writes, in order:
  RLY-1 = 50001
  ALF-1 = 50000
40 new stories into the same gap: every rank reads as distinct after all 40
```

In the app, with each reorder request held for 1.5s: two Down clicks on the first story. It drops two slots and stays there while the replies land one at a time (before this change the first reply pulled it back up a slot); the capture also asserted the second request waited for the first and the order held after a reload.

![two nudges down with a slow server](backlog-rank-swap-video-1.gif)
