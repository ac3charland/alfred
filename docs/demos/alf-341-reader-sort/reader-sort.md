---
branch: claude/zealous-rubin-z3moaa
---

# Reader: sort the reading list by newest or oldest

*2026-12-24T15:37:21.734Z*

The reading list gains a **Sort by** menu: Newest (the default) or Oldest, by when each post arrived. The choice survives moving between views and resets on reload. The archive has no menu and stays newest first.

Both lists read at most their 200 newest posts, so with more than 200 unread, Oldest starts from the oldest of those 200.

One journey in the running app through the Playwright harness, with three unread and two archived posts seeded out of order. **1 — opens newest first**, and the menu offers the two orders.

![](reader-sort-image-1.png)

**2 — Oldest picked.** The rows flip to Sep 14, 15, 16, and the trigger turns teal to show the list is off its default.

![](reader-sort-image-2.png)

**3 — the archive**, with Oldest still chosen on the reading list: no menu, and Sep 11 above Sep 10.

![](reader-sort-image-3.png)

**4 — back on the reading list.** Still Oldest.

![](reader-sort-image-4.png)

**5 — after a reload.** Newest again.

![](reader-sort-image-5.png)

**6 — on a phone.** The control wraps under the health dots.

![](reader-sort-image-6.png)

The new header baseline: the control off its default beside all three health dots, the widest the header gets.

![](reader-sort-image-7.png)
