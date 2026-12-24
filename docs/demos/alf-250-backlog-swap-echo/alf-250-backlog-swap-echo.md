---
branch: alf-362/replay-250-a-r2
---

# Backlog chevron swaps no longer snap back or flash to the top

*2026-12-24T19:39:48.020Z*

ALF-250: nudging a story with the single chevrons made it jump back up and slide down again, and past a point the arrows stopped moving it. Two server echoes overwrote the screen. First, swap_code_priority parked the clicked story at min(priority)-1 before handing out the two ranks, and realtime broadcast that park, so the row flashed to the top of the whole Backlog mid-swap. Second, a burst of clicks commits one swap at a time, and each earlier step's echo (its HTTP response and its realtime UPDATE) carried a rank the burst had already moved past, which pulled the row back up. Any click in that window picked its 'visible neighbour' from the wrong order and swapped the wrong pair, sometimes undoing the move.

The script below runs the real migrations on a throwaway Postgres twice, before and after 0042. It clicks Down on the second of four stories and lists every row write the swap makes, which is exactly the set of realtime UPDATEs the open Backlog receives. Before 0042, ALF-3 is first written to -5, above ALF-4 and so at the very top. After 0042 each row is written once, straight to its final rank.

```bash
node docs/demos/alf-250-backlog-swap-echo/reproduce.mjs
```

```output

── BEFORE (migrations through 0041) ──
Backlog before:  ALF-4@-4  ALF-3@-3  ALF-2@-2  ALF-1@-1
Click Down on ALF-3 → swap_code_priority('ALF-3', 'ALF-2')
Realtime UPDATEs the browser receives, in order:
  ALF-3 → -5   (TRANSIENT — not its final rank)
  ALF-2 → -3   (final rank)
  ALF-3 → -2   (final rank)
Backlog after:   ALF-4@-4  ALF-2@-3  ALF-3@-2  ALF-1@-1

── AFTER (with 0042_swap_priority_single_write) ──
Backlog before:  ALF-4@-4  ALF-3@-3  ALF-2@-2  ALF-1@-1
Click Down on ALF-3 → swap_code_priority('ALF-3', 'ALF-2')
Realtime UPDATEs the browser receives, in order:
  ALF-2 → -3   (final rank)
  ALF-3 → -2   (final rank)
Backlog after:   ALF-4@-4  ALF-2@-3  ALF-3@-2  ALF-1@-1
```

On the client side (code-store.tsx), the store now counts the chevron swaps each story has applied on screen but not yet had acknowledged. While a story has one pending, any priority echoed for it (from an earlier step's response or from realtime) is held back. The response to the story's last pending swap supplies its settled rank, so a multi-click burst stays where the clicks put it.
