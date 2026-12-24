---
branch: alf-377/replay-314-opus-medium
---

# A folder ranks each task by its most important subtask

*2026-12-24T21:12:15.786Z*

A folder used to rank each top-level task by its OWN priority and due date, while the By-Priority and Today screens rank by the best of the task and its active descendants. So a Low-priority project hiding a High, soon-due subtask sank below a Medium task in its folder, yet led the By-Priority screen. All three now share one rollup (`effectiveKey` / `rankNodes` in `frontend/lib/priority.ts`).

**Before** — the Work folder, sorted by Priority: the Medium task leads, and the Low parent with a High subtask due Dec 26 sinks.

![](folder-sort-rollup-image-1.png)

**After** — the same folder: the parent ranks as its High subtask does, so it leads.

![](folder-sort-rollup-image-2.png)

**After, sorted by Due date** — the same rollup leads on the date: the subtask due Dec 26 beats the task due Dec 28. (Before the fix, the undated parent sank to the bottom in this mode too.)

![](folder-sort-rollup-image-3.png)

**The By-Priority screen, same data** — the order the folder now mirrors: Plan the offsite (Low, carrying the High subtask) above Read the postmortem (Medium).

![](folder-sort-rollup-image-4.png)
