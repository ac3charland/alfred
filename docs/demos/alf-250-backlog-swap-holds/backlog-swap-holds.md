---
branch: alf-362/replay-250-c-r2
---

# Backlog Down nudges hold their place while the server catches up (ALF-250)

*2026-12-24T20:49:01.586Z*

Nudging a story **Down** in the Backlog used to make it jump back up and then slide down, and a click landing in that window could re-rank the wrong pair, so the arrows seemed to stop working. Two things fed the screen a priority older than the one it already showed:

1. **The swap RPC's own row writes.** `swap_code_priority` parked the story at `min(priority) - 1` (above every story) before landing it. `code_items` is in the Realtime publication, so every open tab got that parked rank as a real re-rank.
2. **Each step's answer.** A burst of Down clicks is applied on screen at once and then sent one swap at a time. The store applied each step's response as it came back, so step 1's answer moved the row back to its rank after step 1 only, onto the rank step 2 had already given the next story. Two stories then shared a rank, and a Down click swapped two equal values.

The fix: the store now keeps a row's on-screen priority while any of its swaps is still waiting for the server, so a realtime echo or an earlier answer can't move it. Migration 0042 makes the swap a single deferred-constraint `UPDATE`, so each row is written once, at its final rank.

## 1 · The Backlog, driven in a real browser

`with-app.sh` builds and boots the real Next app against the E2E suite's in-memory Supabase mock and runs `backlog-swap.mjs`. It nudges ALF-1 Down twice in one burst and holds both `/api/code/reorder` requests. While they are held it pushes a realtime echo of the parked rank (ALF-1 at 0, what the old RPC streamed). Then it releases the answers one at a time and reloads.

**Before** (the same script on the unfixed store): ALF-1 flashed to the top on the echo, then snapped back up once the first answer arrived. At that point ALF-1 and ALF-3 both had rank 2. Only the second answer brought it back down:

    seeded                                                     ALF-1 → ALF-2 → ALF-3 → ALF-4
    Down ×2 (both swaps on screen, none answered)              ALF-2 → ALF-3 → ALF-1 → ALF-4
    realtime: ALF-1 parked at rank 0 mid-swap                  ALF-1 → ALF-2 → ALF-3 → ALF-4
    1st swap answered (ALF-1 at 2 — already stale)             ALF-2 → ALF-1 → ALF-3 → ALF-4
    2nd swap answered                                          ALF-2 → ALF-3 → ALF-1 → ALF-4
    after a full reload (the server order)                     ALF-2 → ALF-3 → ALF-1 → ALF-4


Before, on the realtime echo, ALF-1 jumps to the top:

![before: ALF-1 flashed to the top on the parked echo](backlog-swap-holds-image-1.png)

Before, after the first (stale) answer, ALF-1 is back above ALF-3:

![before: ALF-1 snapped back above ALF-3](backlog-swap-holds-image-2.png)

**After:** ALF-1 stays where the two clicks put it at every step, and the reload confirms the server agrees.

```bash
docs/demos/alf-250-backlog-swap-holds/with-app.sh
```

```output
seeded                                                     ALF-1 → ALF-2 → ALF-3 → ALF-4
Down ×2 (both swaps on screen, none answered)              ALF-2 → ALF-3 → ALF-1 → ALF-4
realtime: ALF-1 parked at rank 0 mid-swap                  ALF-2 → ALF-3 → ALF-1 → ALF-4
1st swap answered (ALF-1 at 2 — already stale)             ALF-2 → ALF-3 → ALF-1 → ALF-4
2nd swap answered                                          ALF-2 → ALF-3 → ALF-1 → ALF-4
after a full reload (the server order)                     ALF-2 → ALF-3 → ALF-1 → ALF-4
```

After, on the realtime echo, ALF-1 stays third:

![after: the parked echo leaves ALF-1 in place](backlog-swap-holds-image-3.png)

After the first (stale) answer, ALF-1 is still below ALF-3:

![after: the stale answer leaves ALF-1 below ALF-3](backlog-swap-holds-image-4.png)

## 2 · The swap RPC writes each row once

`swap-row-stream.ts` stands up a throwaway Postgres with every migration applied (the integration suite's own cluster and migrator) and records each row write of one swap with an `AFTER UPDATE … FOR EACH ROW` trigger. That is one Realtime message per write.

**Before** 0042 (same script with migrations through 0041), there were three writes, and the first parked ALF-3 above everything:

    ranks before: ALF-3=-3 ALF-2=-2 ALF-1=-1
      row write 1: ALF-3 → -4
      row write 2: ALF-2 → -3
      row write 3: ALF-3 → -2


**After:** two writes, each straight to its final rank:

```bash
node --no-warnings docs/demos/alf-250-backlog-swap-holds/swap-row-stream.ts
```

```output
ranks before: ALF-3=-3 ALF-2=-2 ALF-1=-1
select swap_code_priority('ALF-3', 'ALF-2')  -- as authenticated
  row write 1: ALF-2 → -3
  row write 2: ALF-3 → -2
```
