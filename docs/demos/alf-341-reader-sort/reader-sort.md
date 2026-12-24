---
branch: claude/zealous-rubin-z3moaa
---

# Reader: sort the reading list by newest or oldest

*2026-12-24T15:20:26.455Z*

The reading list gains a **Sort by** menu: Newest (the default) or Oldest, by when each post arrived. The choice survives moving between views and resets on reload. The archive has no menu: it reads only its 200 most recent posts, so "oldest" there would not be the oldest.

Captured in the running app through the Playwright harness, with three posts seeded out of order. **1 — opens newest first**, and the menu offers the two orders.

![](reader-sort-image-1.png)

**2 — Oldest picked.** The rows flip to Sep 14, 15, 16, and the trigger turns teal to show the list is off its default.

![](reader-sort-image-2.png)

**3 — on a phone**, the control wraps under the health dots.

![](reader-sort-image-3.png)

The new header baseline: the control off its default beside all three health dots, the widest the header gets.

![](reader-sort-image-4.png)
