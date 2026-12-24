---
branch: alf-377/replay-250-sonnet-high-r3
---

# ALF-250: Backlog re-ranks stay where you put them

*2026-12-24T22:25:15.985Z*

Two quick clicks on **Move ALF-2 down**, with the server's answers held back and then released one at a time. Both clicks show at once: ALF-2 sits below ALF-4.

**Before**, once the first of the two swaps is answered: ALF-2 jumps back up above ALF-4, then slides down again when the second lands.

![](priority-swap-image-1.png)

**After**, at the same moment: ALF-2 stays where it was put. Ranks are read back only once every write is saved.

![](priority-swap-image-2.png)

With the Alfred project filter on, RLP-1 (hidden) still ranks above ALF-3.

**Before**: ALF-3 is the first row shown, so **to top of list** (the top right arrow on its row) is greyed out, although it is not at the top of the Backlog.

![](priority-swap-image-3.png)

**After**: the arrow is offered.

![](priority-swap-image-4.png)
