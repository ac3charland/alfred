---
branch: alf-362/replay-250-b-r2
---

# ALF-250: Backlog chevron swaps stay put and stay live

*2026-12-24T19:39:35.026Z*

**Bug:** in the Backlog, a single chevron click jumped the story up before it slid into place, and in a burst of clicks the arrows could stop doing anything. Two causes. (1) `swap_code_priority` parked the story on a `min - 1` sentinel before giving it its real rank. Realtime broadcasts every row write, so open tabs saw it jump to the very top first. Its plain SELECTs also let an overlapping swap read stale ranks and 409, which rolled the client back. (2) The store applied each burst step's server answer, and realtime echoes of it, over the newer local rank. That rewound the row onto a neighbour's rank, so the next swap between the two tied rows changed nothing. Bursts could also race each other to the server.

**Fix:** migration `0042` swaps both ranks in one locked statement, one write per story. The store queues bursts and holds back stale priorities while a story still has a swap queued.

The real-Postgres suite: the swap writes each story once, and overlapping swaps serialise:

```bash
npm run -s test:integration -w database 2>&1 | grep 'ALF-250'
```

```output
✓ swap_code_priority writes each story once, at its final rank — no sentinel for realtime to echo (ALF-250) — wrote only ALF-6=-7, ALF-7=-6
✓ two overlapping swaps sharing a story serialise instead of 409ing on a stale rank (ALF-250) — the second swap waited for the first and swapped from its committed ranks
```

The store: a burst holds its place from the first click until its final echo lands, refuses to swap tied rows, sends bursts in order, and a row that unmounts mid-debounce still syncs its swaps:

```bash
npm run -s test -w frontend -- lib/stores/code-store.test.tsx components/code/backlog/backlog-row.test.tsx -t 'ALF-250' --verbose --reporters=default 2>&1 | grep -E '✓' | sed -E 's/ \([0-9]+ ms\)//; s/^ +//' | LC_ALL=C sort
```

```output
✓ applyReorderOptimistic refuses to swap two stories holding the same rank (ALF-250)
✓ ignores a realtime echo of an earlier step while the burst is still syncing
✓ ignores a stale echo that lands before the burst has even been sent
✓ ignores an earlier step’s echo that trails the burst’s last response, until its own echo lands
✓ ignores an earlier step’s response for a story a later step still moves
✓ sends a second burst only once the first has finished syncing
✓ still syncs the swaps it queued when it unmounts before the debounce fires (ALF-250)
```
