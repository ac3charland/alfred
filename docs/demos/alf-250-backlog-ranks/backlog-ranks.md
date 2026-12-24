---
branch: alf-377/replay-250-sonnet-high-r1
---

# ALF-250: Backlog stories that would not swap

*2026-12-24T22:17:52.315Z*

**Cause 1: ties only the browser sees.** Hosted Supabase renders a `double precision` rank to 15 significant digits. Midpoint ranking halves a gap on each dispatch, so two distinct ranks end up reading the same, and swapping them moves nothing. Separately, the old swap wrote three row versions, one a temporary top-of-list value, and realtime broadcasts each.

Before migration 0042, on a real Postgres rendering floats as Supabase does:

```bash
node docs/demos/alf-250-backlog-ranks/rank-probe.mjs before
```

```output
after 47 dispatches, two stories read as the same rank
swapping them returns -1.99999999999999 and -1.99999999999999
one swap broadcasts 3 row versions over realtime
```

With it:

```bash
node docs/demos/alf-250-backlog-ranks/rank-probe.mjs after
```

```output
60 dispatches, every rank still reads differently
one swap broadcasts 2 row versions over realtime
```

**Cause 2: the screen listening to stale answers.** ALF-2 starts on top and is nudged Down twice, so it should end at the bottom. Both clicks are on screen:

![](backlog-ranks-image-1.png)

Before the fix, the reply to the first swap arrives while the second is in flight and pulls ALF-2 back up:

![](backlog-ranks-image-2.png)

After the fix, the same moment. ALF-2 stays put:

![](backlog-ranks-image-3.png)
