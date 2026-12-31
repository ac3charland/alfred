---
branch: claude/vibrant-heisenberg-j3ix1z
---

# The Inbox capture box stays in view while you type on an iPhone

*2026-12-31T21:42:00.488Z*

Bug report ALF-396: in the iPhone home-screen app, tapping the Inbox capture box is fine, but the first keystroke pans the page until only the box's bottom edge shows below the bar.

**In progress.** The cause is being narrowed on a real phone with a temporary test page (`frontend/app/api/kb-probe`), since no emulator raises an iPhone's keyboard. The fix and its before and after replace this note.
