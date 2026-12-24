---
branch: alf-377/replay-314-sonnet-xhigh
---

# Folders rank a task by its highest-ranked open subtask

*2026-12-24T21:04:01.365Z*

Seed: the Work folder holds two Medium tasks, an unprioritised one, and "Launch the new site" — itself Low, with a High subtask that is overdue.

**The reference: By Priority** already ranked the parent first, by its subtask. It now goes through the shared sort, and a re-shot after the change was byte-identical to this one.

![](folder-rollup-sort-image-1.png)

**Before:** the Work folder ranked the same parent by its own Low level, under both Medium tasks (Due date mode did the same).

![](folder-rollup-sort-image-2.png)

**After, Sort by: Priority:** the parent leads, matching By Priority. Its badge still shows its own Low; only the order rolls up.

![](folder-rollup-sort-image-3.png)

**After, Sort by: Due date:** the undated parent sorts by its subtask's Jan 5, ahead of the task due Dec 31.

![](folder-rollup-sort-image-4.png)
