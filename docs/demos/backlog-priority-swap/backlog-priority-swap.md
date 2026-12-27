---
branch: alf-377/replay-250-sonnet-solo-r3
---

# ALF-250: two stories could not swap priority

*2026-12-27T06:13:22.257Z*

Two defects in the database, shown by booting a throwaway Postgres with and without migration 0042. **Stuck pair:** Supabase prints a float to 15 digits, so two ranks can reach the browser equal and a swap changes nothing on screen. **Jumping row:** the swap parked one story at a temporary rank (-3 below), and Realtime publishes that write too.

```bash
node docs/demos/backlog-priority-swap/wire-ranks.mts
```

```output
BEFORE (migrations up to 0041)
  browser reads   ALF-49 = -2, ALF-50 = -2
  after a swap    ALF-49 = -2, ALF-50 = -2
  Realtime sees   ALF-49 -> -3; ALF-50 -> -2; ALF-49 -> -2
AFTER (with 0042)
  browser reads   ALF-49 = 1.25, ALF-50 = 1.125
  after a swap    ALF-49 = 1.125, ALF-50 = 1.25
  Realtime sees   ALF-49 -> 1.125; ALF-50 -> 1.25
```

One defect in the browser. The first swap's reply is held, a second click lands, then the reply is released. After two clicks on ALF-3's Down chevron:

![](backlog-priority-swap-image-1.png)

Before the fix, the first reply dragged ALF-3 back up a slot:

![](backlog-priority-swap-image-2.png)

After the fix, it stays where it was put:

![](backlog-priority-swap-image-3.png)
