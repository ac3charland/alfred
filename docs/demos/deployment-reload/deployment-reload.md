---
branch: claude/clever-cannon-k5cpv1
---

# Returning to a tab on an old deployment reloads it (ALF-297)

*2026-12-24T15:32:33.219Z*

The same code was built twice as two deployments, `dpl_A` and `dpl_B`. One tab stayed open while the server on port 3000 was swapped between them, so the check, the reload and `/api/deployment` are all real. The orange label was added to the open page by the capture script; it is not part of the app, and a reload removes it. The backend is the E2E mock.

**1. A tab loaded from deployment A, one post in the list.** While you are away, the server becomes deployment B and a second post arrives.

![](deployment-reload-image-1.png)

**2. Coming back reloads the page at once.** The label is gone, so this is a fresh page from B, and the new post is drawn by it.

![](deployment-reload-image-2.png)

**3. The same again, with a half-typed draft.** The deployment changes and a third post arrives. The page keeps the draft and says a reload is waiting. The capture script confirmed the browser had already received the third post at this point, yet the list still shows two: the old code does not draw it.

![](deployment-reload-image-3.png)

**4. Enter submits the draft.** The save finishes, then the page reloads and the third post appears. The script confirmed the new Inbox item was saved.

![](deployment-reload-image-4.png)

To reproduce the behavior from a checkout, run `npm run test:e2e -w frontend -- deployment-reload`. It also pins what a screenshot can't show: with no draft, data that reaches the browser before the check answers stays undrawn.
