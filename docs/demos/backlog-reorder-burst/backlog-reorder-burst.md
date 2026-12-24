---
branch: alf-362/replay-250-a-r1
---

# Backlog chevron bursts sync as one write of their final ranks (ALF-250)

*2026-12-24T19:47:27.275Z*

**The bug.** Clicking a Backlog row's Down chevron (more often in a quick burst) made the row jump back up the list and slide down again, and past a point the arrows seemed to stop working. The Backlog subscribes to code_items UPDATEs over realtime, and logical replication delivers every row *write*. The old sync replayed each click as its own swap_code_priority, and each swap first parks a row on a sentinel rank (min - 1) before assigning. So every click echoed back as 'this story is now the top of the whole Backlog', followed by each intermediate rank of the burst, all landing on top of the newer local order. Each step's HTTP response did the same, and a click made mid-replay swapped against a neighbour that was no longer really there.

**The fix.** A burst is committed as ONE reorder_code_priorities(refs, priorities) call with every touched story's final rank. The call writes each row once and refuses ranks that aren't a permutation of those stories' current ones. In the store, bursts sync one at a time, and a story with unsynced swaps ignores any priority the server reports for it.

Below, a real throwaway Postgres with every migration applied: four stories ranked 1..4, a trigger logging each priority write (the stream realtime hands the Backlog), and the same three-click Down burst committed both ways. Each line shows the slot (0 = top) the write leaves ALF-11 in for a subscriber applying the echoes in order. Under AFTER, the brief slot-2 reading is a subscriber holding *none* of the final ranks yet (ALF-11 ties ALF-14's old rank). The tab that clicked already holds all of them, so each echo there is a no-op.

```bash
node docs/demos/backlog-reorder-burst/burst-writes.mjs
```

```output
Start: ALF-11..ALF-14 ranked 1..4. The burst clicks ALF-11 Down three times.
Local (optimistic) order after the clicks: ALF-11 in slot 3.

BEFORE — one swap_code_priority per click, the stream realtime delivers:
  ALF-11 :=   0   → ALF-11 shows in slot 0
  ALF-12 :=   1   → ALF-11 shows in slot 0
  ALF-11 :=   2   → ALF-11 shows in slot 1
  ALF-11 :=   0   → ALF-11 shows in slot 0
  ALF-13 :=   2   → ALF-11 shows in slot 0
  ALF-11 :=   3   → ALF-11 shows in slot 2
  ALF-11 :=   0   → ALF-11 shows in slot 0
  ALF-14 :=   3   → ALF-11 shows in slot 0
  ALF-11 :=   4   → ALF-11 shows in slot 3

AFTER — one reorder_code_priorities call with the burst’s final ranks:
  ALF-11 :=   4   → ALF-11 shows in slot 2
  ALF-12 :=   1   → ALF-11 shows in slot 2
  ALF-13 :=   2   → ALF-11 shows in slot 2
  ALF-14 :=   3   → ALF-11 shows in slot 3

A burst computed against ranks that have since moved is refused, not applied:
  refused — reorder_code_priorities: ranks are not a permutation of the stories' current ranks (stale reorder)
```
