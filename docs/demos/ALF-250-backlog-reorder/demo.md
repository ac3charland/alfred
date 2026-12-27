---
branch: alf-382/replay-250-sonnet-medium-r1
---

# ALF-250: Backlog reordering stays in step with the server

*2026-12-27T19:28:16.190Z*

Two faults. **Server:** a swap parked one row on min(priority)-1, and Realtime broadcasts every row version, so open tabs saw the story jump to the top and back. Before 0042, swapping A (rank 2) with B (rank 3) under one TOP story wrote A=0, B=2, A=3. **Client:** swaps were sent per row after a debounce (out of click order, lost on unmount), and any response or echo overwrote newer clicks.

Real Postgres, every migration applied: the swap now writes each row exactly once.

```bash
npm run -s test:integration -w database 2>/dev/null | grep -E 'ALF-250|passed\.' | sed 's/ — ALF-.*//'
```

```output
✓ swap_code_priority writes each row once, straight to its new rank (ALF-250)
db-integration: 95/95 passed.
```

The real Backlog buttons against a slow stand-in server: click order, late responses, stale echoes, closing mid-write, and 12 seeds of random clicking. On the old code 7 of these failed.

```bash
npm run -s test -w frontend -- backlog-ordering 2>&1 | grep -E '^Tests:'
```

```output
Tests:       16 passed, 16 total
```
