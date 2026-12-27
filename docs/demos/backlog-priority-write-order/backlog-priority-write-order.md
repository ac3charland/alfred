---
branch: alf-382/replay-250-sonnet-medium-r3
---

# Backlog re-ranks reach the server in click order (ALF-250)

*2026-12-27T19:50:00.981Z*

A chevron swap means *exchange whatever these two stories hold now*, so it only composes if swaps reach the database one at a time, in click order. Before this fix each row sent its own burst, so two could be in flight together; older responses and realtime echoes (including the swap RPC's parking rank) overwrote newer clicks; and a failure restored stale values. The run below covers the store, the row and the write queue: one request in flight at a time (swaps and jumps alike), no overwrite by an older response or an echo, a failure cancelling everything made on top of it, click order across controls, and no click lost on unmount.

```bash
npm test -w frontend -- rank-sync code-store.test backlog-row 2>&1 | grep -oE '[0-9]+ failed|Test Suites: +[0-9]+ passed' | sed -E 's/ +/ /g'; npm test -w frontend -- rank-sync code-store.test backlog-row >/dev/null 2>&1 && echo all tests pass
```

```output
Test Suites: 3 passed
all tests pass
```
