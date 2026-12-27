---
branch: alf-382/replay-250-sonnet-medium-r2
---

# ALF-250: rapid Backlog re-ranking keeps the clicked order

*2026-12-27T19:22:58.996Z*

Three stories. Every reorder request is held at the network, so the second click lands while the first is still in flight. Before the fix, the first response overwrote the second click and left two rows tied, so the chevrons stopped doing anything.

Start:

![](ALF-250-priority-swap-image-1.png)

Down on ALF-3 twice; the first request is unanswered:

![](ALF-250-priority-swap-image-2.png)

The first response arrives. ALF-3 stays at the bottom (the second request is only now sent):

![](ALF-250-priority-swap-image-3.png)

After the second response and a hard reload, the server holds the same order:

![](ALF-250-priority-swap-image-4.png)
