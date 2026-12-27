---
branch: alf-382/replay-250-sonnet-medium-r3
---

# Backlog re-ranks reach the server in click order (ALF-250)

*2026-12-27T19:16:28.580Z*

A chevron swap means *exchange whatever these two stories hold now*, so it only composes if swaps reach the database one at a time, in click order. Before this fix each row sent its own burst, so two could be in flight together; older responses and realtime echoes (including the swap RPC's parking rank) overwrote newer clicks; and a failure restored stale values. Seven tests, red before the fix, pin: one request in flight at a time, no overwrite by an older response, a failure undoing the queued swaps, a realtime echo triggering a re-read instead of moving rows (two cases), click order across rows, and no click lost when a row unmounts.

```bash
npm test -w frontend -- code-store.test backlog-row -t ALF-250 2>&1 | grep -oE '[0-9]+ (passed|failed), [0-9]+ total$' | sed -E 's/, [0-9]+ total//'
```

```output
2 passed
7 passed
```
