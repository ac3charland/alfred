---
branch: alf-377/replay-314-sonnet-high
---

# Folders rank a task by its highest-ranked subtask (ALF-314)

*2026-12-24T21:01:10.861Z*

A folder ranked each top-level task by its own priority only, so a Low parent hiding a High subtask sat below a Medium task. Every ranked task view now calls one function, `sortNodesBy` (`frontend/lib/tasks/task-sort.ts`), which ranks a task by the best of itself and its active subtree.

Seed: "Launch the site" (Low, with a High subtask), "Draft the board deck" (Medium), "Read the postmortem" (Low, due Mar 2099), "Plan the offsite" (no priority, with a subtask due in 2020).

**Before** — folder sorted by Priority: the Low parent with a High subtask is third.

![](folder-sort-subtree-rank-image-1.png)

**After** — it leads the folder.

![](folder-sort-subtree-rank-image-2.png)

**Before** — folder sorted by Due date: the parent with an overdue subtask is last.

![](folder-sort-subtree-rank-image-3.png)

**After** — the overdue subtask carries its parent to the top. The two undated tasks below still order by priority, so the High subtask keeps Launch above the Medium deck.

![](folder-sort-subtree-rank-image-4.png)

By Priority and Today now use the same function; their order is unchanged by this work.

![](folder-sort-subtree-rank-image-5.png)

![](folder-sort-subtree-rank-image-6.png)
