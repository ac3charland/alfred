# ALF-387 mobile audit

A snapshot of the phone experience before the ALF-387 refactor: 75 app states captured at
390x844 with touch, measured by a layout probe, and read by one reviewer per module. The
`shots/...` paths in these reports name captures that were not committed; the before/after pairs
that matter are in the [demo doc](../../demos/ALF-387-mobile-design/mobile-design.md).

| Report | Covers |
| --- | --- |
| [history.md](./history.md) | Every past mobile fix, its root-cause class, and where the same cause was still latent |
| [primitives.md](./primitives.md) | The shared atoms and hooks, and what each did or didn't do on touch |
| [audit-tasks.md](./audit-tasks.md) | Tasks, Today, Priority, folders, week plan |
| [audit-code.md](./audit-code.md) | Code module: landing, board, backlog, story detail, dialogs |
| [audit-comms.md](./audit-comms.md) | Comms queue, People, Rubric, Examples |
| [audit-reader-wiki.md](./audit-reader-wiki.md) | Reader and Wiki |
| [audit-shell-habits.md](./audit-shell-habits.md) | Shell (header, drawer, search, login) and Habits |

## What the audit concluded

Past fixes were applied at call sites, so each new screen shipped the same bug again. Seven causes
account for nearly every finding:

1. No shared atom had a touch size, so every icon button, menu row and chip was under 44px.
2. Two definitions of "mobile" (`md:` width and `touch:`), with `touch:` used by Habits only.
3. Overlays (form dialogs, menus, popovers, the nav drawer) had no height cap, scroll or keyboard handling.
4. User text without `min-w-0` or a wrap rule widened the page.
5. Controls and information reachable only by hover or a `title=` tooltip.
6. Outside-dismiss on `pointerdown` cancelled an edit when a scroll started.
7. Safe-area insets were inert without `viewport-fit=cover`.

The conventions that came out of it are the `mobile-design` skill.

## Left for later

Each is a design call rather than a defect with one right answer:

- Habit grid month labels (SH-12) and a "Log today" button (SH-13)
- Wiki tap-to-preview (RW-M3), RW-M5, RW-L5, RW-L6
- Unblock as the primary action on a blocked story (CODE-16), board lane scroll-snap (CODE-09), chart ceiling (CODE-18)
- Comms verb order (comms-11), a shared person form (comms-14), undo for removing a handle
- Task drop-zone dead space (T16), delete confirmations
- A visible reason for a disabled "Send to Instapaper" on reader rows
- Wiki web dots stay 24px: the force layout places them closer than 44px, and the landing list reaches every page
- A bottom tab bar, tap-to-toggle task details, tappable chart bars
