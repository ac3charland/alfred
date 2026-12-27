---
branch: alf-382/replay-314-sonnet-medium
---

# Folder sort ranks a task by its highest-ranked subtask

*2026-12-27T19:19:16.688Z*

ALF-314. A Low task with a High, overdue subtask, beside a Medium task, in one folder sorted by Priority. Before the fix the folder ranked each row by its own priority, so the Medium task led.

![](folder-rollup-rank-image-1.png)

After: the parent ranks by its subtask, as on By Priority and Today. Its own chip still reads Low.

![](folder-rollup-rank-image-2.png)

Sorted by Due date, the folder rolls up the same way: the undated parent ranks by its subtask's overdue date, above a High task due in 2099.

![](folder-rollup-rank-image-3.png)
