---
branch: alf-362/replay-250-c-r1
---

# Backlog nudges no longer flash, collide or stall

*2026-12-24T20:44:20.023Z*

Nudging a story down the Backlog with the single chevrons flashed it up to the top and back, and a run of nudges eventually stopped moving it (ALF-250). Two defects in `swap_code_priority`: it parked the first story at a sentinel rank (`min(priority) - 1`, the top of the whole Backlog) for the middle of three single-row UPDATEs — and Supabase realtime broadcasts every row version, so every open tab saw the story leap to the top mid-swap; and it read both ranks without a row lock, so a second nudge on the same story sent while the first was still in flight wrote a rank the first had already handed away, and the unique constraint answered 409. The client rolled that batch back to values that no longer matched the server, leaving local ties that later swaps exchanged for nothing — until a top/bottom-of-project jump gave the story a fresh rank.

The script stands up a throwaway Postgres twice — without and with migration 0042 — seeds four stories, records every row version one swap writes (what realtime broadcasts), then fires two overlapping nudges on one story: the second sent before the first commits.

```bash
node docs/demos/backlog-swap-atomic/reproduce.mjs
```

```output

── migrations before this branch (through 0041) ──
  Backlog:               ALF-4=-4  ALF-3=-3  ALF-2=-2  ALF-1=-1
  one swap broadcasts:   ALF-4→-5, ALF-3→-4, ALF-4→-3
  Backlog:               ALF-3=-4  ALF-4=-3  ALF-2=-2  ALF-1=-1
  overlapping 2nd swap:  23505 duplicate key value violates unique constraint "code_items_priority_key"
  Backlog:               ALF-3=-4  ALF-2=-3  ALF-4=-2  ALF-1=-1

── every migration, 0042 included ──
  Backlog:               ALF-4=-4  ALF-3=-3  ALF-2=-2  ALF-1=-1
  one swap broadcasts:   ALF-3→-4, ALF-4→-3
  Backlog:               ALF-3=-4  ALF-4=-3  ALF-2=-2  ALF-1=-1
  overlapping 2nd swap:  OK
  Backlog:               ALF-3=-4  ALF-2=-3  ALF-1=-2  ALF-4=-1
```

Before: one swap broadcasts three writes, the first parking ALF-4 at -5 — above every story — and the overlapping nudge fails with 23505 (PostgREST's 409), leaving ALF-4 one slot short of where the clicks sent it. After: a swap writes only the two exchanged ranks, and the overlapping nudge waits for the first one's row lock, then composes with it — ALF-4 ends at the bottom, where two Down clicks put it.

The database fix covers the flash to the very top and the failed nudge. The other half lives in the browser store, which has no screen of its own to capture here: mid-burst, the server's reply and realtime echo for an EARLIER swap carried a rank the user had already clicked past, so the row snapped back a slot or two and then slid down again — and was briefly tied with a neighbour, so a click in that window exchanged equal ranks and did nothing. The store now leaves a story's rank to the optimistic state until its last swap in flight answers, sends each batch only after the one before it (swaps are relative, so they must reach the server in click order), and gives a swap request 15s before it fails and rolls back rather than stalling the queue. The Backlog's Project filter is not a cause: it only decides which visible row is the neighbour, and the swap semantics are the same either way.
