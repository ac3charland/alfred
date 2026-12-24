---
branch: alf-377/replay-216-sonnet-high
---

# ALF-216 — drag an Inbox task onto the folder it is labelled with

*2026-12-24T21:02:05.343Z*

An Inbox row can already carry a folder (the classifier fills it in) while still waiting to be dispatched. Dragging it onto that same folder did nothing: the drop compared the target with the row's folder label, not with where the row actually lives.

**Start** — the task sits in the Inbox, labelled Work.

![](demo-image-1.png)

**Before the fix** — after dragging it onto Work and releasing, it is still in the Inbox.

![](demo-image-2.png)

**After the fix** — the same drag, held over Work.

![](demo-image-3.png)

Released: the task leaves the Inbox…

![](demo-image-4.png)

…and lives in Work.

![](demo-image-5.png)
