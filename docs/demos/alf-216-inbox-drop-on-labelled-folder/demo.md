---
branch: alf-377/replay-216-sonnet-high
---

# ALF-216 — drag an Inbox task onto the folder it is labelled with

*2026-12-24T21:18:59.177Z*

An Inbox row can already carry a folder (the classifier fills it in) while still waiting to be dispatched. Dragging it onto that same folder did nothing: the drop compared the target with the row's folder label, not with where the row actually lives.

**Start** — the task sits in the Inbox, labelled Work.

![](demo-image-1.png)

**The drag** — held over Work, which lights up as a drop target. This frame is the same before and after the fix.

![](demo-image-2.png)

**Before the fix** — released over Work, then Work opened: it is empty. The task never left the Inbox.

![](demo-image-3.png)

**After the fix** — the same release. The task leaves the Inbox…

![](demo-image-4.png)

…and lives in Work.

![](demo-image-5.png)
