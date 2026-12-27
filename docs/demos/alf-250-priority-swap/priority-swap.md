---
branch: alf-377/replay-250-sonnet-solo-r2
---

# ALF-250: the Backlog arrows no longer jump back or stick

*2026-12-27T06:19:38.206Z*

The Down arrow on ALF-1 is clicked three times while each swap response is held for 1.2 s. Both recordings are the real app (Playwright against the mock backend).

**Before** (base code): ALF-1 reaches 4th place, then each response drags it back up and it slides down again. Order on screen, one line per change:

    ALF-1 ALF-2 ALF-3 ALF-4 ALF-5
    ALF-2 ALF-1 ALF-3 ALF-4 ALF-5
    ALF-2 ALF-3 ALF-1 ALF-4 ALF-5
    ALF-2 ALF-3 ALF-4 ALF-1 ALF-5
    ALF-2 ALF-1 ALF-3 ALF-4 ALF-5
    ALF-2 ALF-3 ALF-1 ALF-4 ALF-5
    ALF-2 ALF-3 ALF-4 ALF-1 ALF-5

![](priority-swap-image-1.gif)

**After**: each click moves the row once, and no response moves it again.

    ALF-1 ALF-2 ALF-3 ALF-4 ALF-5
    ALF-2 ALF-1 ALF-3 ALF-4 ALF-5
    ALF-2 ALF-3 ALF-1 ALF-4 ALF-5
    ALF-2 ALF-3 ALF-4 ALF-1 ALF-5

![](priority-swap-image-2.gif)

**Database, before** (migrations up to 0041): one swap writes three rows, the first putting ALF-1 above the whole Backlog (realtime sends that to open tabs), and an overlapping swap fails.

```bash
node docs/demos/alf-250-priority-swap/swap-writes.mts 41
```

```output
ranks before: ALF-3=-3 ALF-2=-2 ALF-1=-1
row writes published by swap(ALF-1, ALF-2):
  ALF-1 -> -4
  ALF-2 -> -1
  ALF-1 -> -2
overlapping swap(ALF-1, ALF-3): duplicate key value violates unique constraint "code_items_priority_key"
```

**Database, after** (with 0042): one write per story, and the second swap waits for the first.

```bash
node docs/demos/alf-250-priority-swap/swap-writes.mts 42
```

```output
ranks before: ALF-3=-3 ALF-2=-2 ALF-1=-1
row writes published by swap(ALF-1, ALF-2):
  ALF-1 -> -2
  ALF-2 -> -1
overlapping swap(ALF-1, ALF-3): ok
```
