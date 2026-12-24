---
branch: alf-377/replay-250-sonnet-high-r2
---

# ALF-250: Backlog nudges stay where you put them

*2026-12-24T22:08:59.568Z*

Press the down arrow twice on the top row while the server takes 1.5 s to answer each swap.

**Before:** the row goes down two places, winds back up to the middle when the first reply lands, then slides down again.

![before: the row rewinds when the first reply lands](backlog-priority-order-video-1.gif)

**After:** the row goes down two places and stays there.

![after: the row stays where it was put](backlog-priority-order-video-2.gif)

The second cause was in the database. Realtime sends every row version a transaction writes, and one swap used to write a temporary rank above the whole Backlog, so each open tab briefly showed the story in first place.

```bash
node docs/demos/backlog-priority-order/swap-writes.mjs
```

```output
BEFORE 0042
  ranks before: ALF-3=-3  ALF-2=-2  ALF-1=-1
  rows written: ALF-1=-4  ALF-2=-1  ALF-1=-2
AFTER 0042
  ranks before: ALF-3=-3  ALF-1=-2  ALF-2=-1
  rows written: ALF-2=-2  ALF-1=-1
```
