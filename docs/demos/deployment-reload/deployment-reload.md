---
branch: claude/clever-cannon-k5cpv1
---

# Returning to a tab on an old deployment reloads it (ALF-297)

*2026-12-24T15:09:10.630Z*

The same commit was built twice as two deployments, `dpl_A` and `dpl_B`. One tab stayed open while the server on port 3000 was swapped between them, so the check, the reload and `/api/deployment` below are all real. The orange label was added to the open page by the capture script; it is not part of the app, and a reload removes it. The backend is the E2E mock.

**1. A tab loaded from deployment A, with a half-typed capture.** The server is then swapped to deployment B.

![](deployment-reload-image-1.png)

**2. Coming back to the tab.** The reload is due, but it would destroy the draft, so it waits and says so. The page is still the one from A. New server data is held back meanwhile.

![](deployment-reload-image-2.png)

**3. Enter submits the draft.** The save finishes, then the page reloads: the label is gone and the capture is in the Inbox.

![](deployment-reload-image-3.png)

The same run also covered the two cases with no draft. Returning while the server was still on the page's own deployment left the page open. After swapping the server again, returning reloaded it straight away, with nothing to press.

A screenshot can't show the ordering the ticket asks for: that new data already in the browser is not drawn while the check is still out. `frontend/e2e/deployment-reload.spec.ts` pins it by holding the check's answer until the new data has arrived.
