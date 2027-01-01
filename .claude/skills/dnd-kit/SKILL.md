---
name: dnd-kit
description: >
  Covers dnd-kit drag-and-drop in the frontend: the stable @dnd-kit/core + @dnd-kit/sortable
  line (DndContext, useSortable, SortableContext, useDroppable, DragOverlay, sensors) and how
  it wires into the optimistic task/folder stores. Use when adding
  or debugging any drag interaction — reorder tasks, drag a task into a folder,
  re-nest a subtask, keyboard-accessible DnD — or on
  any import from @dnd-kit/*. Trigger on: "drag and drop", "reorder", "sortable",
  "useSortable", "DndContext", "DragOverlay", "drag to folder", "arrayMove", "sortable tree".
  Pairs with the data-flow, motion, react, and playwright/storybook skills. The newer
  @dnd-kit/react rewrite is separate; the frontend does NOT use it.
---

# dnd-kit Skill — alfred project

> alfred uses the **stable** dnd-kit line (`@dnd-kit/core`, `@dnd-kit/sortable`,
> `@dnd-kit/utilities`, `@dnd-kit/modifiers`). **Not** the ground-up rewrite published as
> `@dnd-kit/react` (still 0.x). See **Version Gotchas** — getting these crossed is the #1 way
> to waste an hour here.

---

## Mental Model

dnd-kit is **headless**: it tracks "what is being dragged" and "what it's over", fires
callbacks, and hands you `transform` values — **it never moves your data or renders a moved
item for you.** You own the DOM, the styles, and the state change. A drag is a transient UI
gesture; the *result* is a normal optimistic store mutation (see the data-flow skill).

Three nested pieces:

```
<DndContext>                      ← one per draggable region. Owns sensors, collision
                                    detection, and the onDrag* callbacks. The drop happens here.
  <SortableContext items={ids}>   ← a sortable LIST. `items` is the ordered array of ids;
                                    it must match the rendered order exactly.
    useSortable({ id })           ← one hook per row. Returns refs/listeners/transform.
  </SortableContext>
  <DragOverlay>…</DragOverlay>    ← optional floating clone of the dragged item.
</DndContext>
```

- `useSortable` is `useDraggable` **and** `useDroppable` fused — every sortable item is both a
  drag source and a drop target, which is what makes reordering work.
- `useDroppable` alone = a **non-sortable drop zone** (a sidebar folder as a "file it here"
  target — alfred reorders that same list through gap droppables instead, see below).
- **The id is everything.** Every draggable/droppable needs a stable, unique `id`. Use the
  item's real `id`. dnd-kit reports drags purely as `active.id` / `over.id` — you map those back
  to your data.

---

## Packages & what each is for

| Package | You import | For |
|---|---|---|
| `@dnd-kit/core` | `DndContext`, `DragOverlay`, `useDraggable`, `useDroppable`, sensors, collision fns | the engine + non-sortable drops |
| `@dnd-kit/sortable` | `SortableContext`, `useSortable`, `arrayMove`, `sortableKeyboardCoordinates`, `*SortingStrategy` | reorderable lists |
| `@dnd-kit/utilities` | `CSS` (`CSS.Transform.toString`) | turn the `transform` object into a CSS string |
| `@dnd-kit/modifiers` | `restrictToVerticalAxis`, `restrictToWindowEdges`, `restrictToParentElement` | constrain motion |

---

## Decision Tree

```
Reordering items WITHIN one flat list (drag row 2 above row 5)?
  → SortableContext + useSortable. Persist with a reorder store action (needs an order column).

Reordering a list whose rows are ALSO drop targets for something else (alfred's subtasks and
sidebar folders — a row means "re-parent"/"file here", a boundary means "insert here")?
  → NOT SortableContext. Keep the rows as plain droppables and add a thin GAP droppable at each
    boundary, its id encoding the slot; resolve the drop to a fractional rank (see below).

Dropping an item ONTO a fixed target (a sidebar folder, Inbox)?
  → useDroppable on each target + useDraggable on the row. On drop, call moveTask(id, folderId).

Moving an item across containers AND reordering (Trello columns)?
  → Multiple SortableContexts inside ONE DndContext; reconcile in onDragOver/onDragEnd.

Nested / arbitrary-depth tree with re-parenting (alfred subtasks)?
  → The hard case. A flat SortableContext can't express depth. Use the projection approach
    (compute target depth+parent from pointer x-offset; forbid dropping a node into its own
    descendant). See "Nested subtasks" below — phase it AFTER flat reorder + drag-to-folder.

Which collision algorithm?
  → Vertical/horizontal sortable LIST → closestCenter (forgiving, the default choice).
  → Dropping a small item onto large zones (folders) → pointerWithin or rectIntersection.
  → rectIntersection alone on a list feels "sticky" — both rects must overlap. Avoid for lists.

Do I need a DragOverlay?
  → Yes if the list scrolls or is taller than the viewport, or you want the dragged item to
    visually detach (lift/shadow). Otherwise the in-place transform is fine.
```

---

## Plain-English → Pattern Table

| When you need to… | Pattern | Key things to know |
|---|---|---|
| **Make a list reorderable** | Wrap rows in `<SortableContext items={ids} strategy={verticalListSortingStrategy}>`; call `useSortable({ id })` in each row | `items` must be the **ordered id array** matching render order. |
| **Apply the drag transform to a row** | `style={{ transform: CSS.Transform.toString(transform), transition }}` + spread `{...attributes} {...listeners}` on the row (or the handle) | `transform`/`transition` come from `useSortable`. Use `CSS.Transform.toString`, not manual string building. |
| **Compute the new order on drop** | `onDragEnd={({active, over}) => { if (over && active.id !== over.id) setOrder(arrayMove(ids, oldIndex, newIndex)) }}` | `arrayMove(array, from, to)` returns a new array. Persist it (see alfred wiring). |
| **Drag a task into a sidebar folder** | `useDroppable({ id: folder.id })` on each `ViewLink`; `useDraggable({ id: item.id })` on the row; `onDragEnd` → `resolveFolderDrop(active.id, over.id, item)` → `moveTask` | **`moveTask` already exists** — drag-to-folder needs no new store action. The resolver takes the item, not its `folder_id`: see Wiring. |
| **Add a dedicated drag handle** so row buttons still click | Spread `{...listeners} {...attributes}` on the handle element and bind it with `setActivatorNodeRef`; keep `setNodeRef` on the row | Without a handle, listeners on the whole row swallow clicks on the rename/delete/expand `IconButton`s. |
| **Stop a drag from hijacking a click** | `useSensor(PointerSensor, { activationConstraint: { distance: 8 } })` | Requires an 8px move before a drag starts, so taps still register as clicks. |
| **Make it keyboard-accessible** | `useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })` | Tab to the handle, Space to lift, Arrows to move, Space to drop, Esc to cancel. This is also what makes drags **testable** (see Testing). |
| **Float a clone while dragging** | `<DragOverlay>{activeId ? <RowPresentation …/> : null}</DragOverlay>`; track `activeId` from `onDragStart`/`onDragEnd` | Render a **presentational** row here, never the `useSortable` one — see Pitfalls (id collision). |
| **Constrain to vertical / within parent** | `modifiers={[restrictToVerticalAxis, restrictToParentElement]}` on `DndContext` | Import from `@dnd-kit/modifiers`. |

---

## Callback / Lifecycle Guarantees

`DndContext` fires, in order, per drag: `onDragStart` → `onDragMove`* → `onDragOver`* →
(`onDragEnd` **or** `onDragCancel`). Exactly one of End/Cancel always fires — pair any
start-state you set with a reset in **both**.

- `onDragStart({ active })` — `active.id` is the picked-up id. Set `activeId` here for the overlay.
- `onDragOver({ active, over })` — `over` is the current drop target or **`null`** (dragged off
  any target). For cross-container moves, reconcile container membership here.
- `onDragEnd({ active, over })` — the commit point. `over` is `null` if dropped on nothing.
  **Always** `if (!over) return;` then `if (active.id !== over.id)` before mutating. Reset `activeId`.
- `onDragCancel` — Esc or programmatic abort. Reset the same transient state as `onDragEnd`.

`active.id` and `over.id` are `UniqueIdentifier` (`string | number`); alfred ids are strings.

---

## Wiring into alfred (the part that makes this a skill, not a doc)

**Drag-to-folder is nearly free.** The tasks store already exposes
`moveTask(id, folderId: string | null)` (optimistically files the subtree — `folder_id` plus
`dispatched_at` — with reconcile/rollback; see data-flow skill). So the *only* new code is the DnD
plumbing: a `DndContext` around the `(tasks)` layout, `useDroppable` on each folder `ViewLink`,
`useDraggable` on `TaskRow`, and `onDragEnd → resolveFolderDrop → moveTask`. Its "already there"
no-op reads the item's **resident** folder, not `folder_id` — an Inbox row's `folder_id` is only a
label (data-flow skill, *Inbox residency*).
Re-parenting a subtask is the same idea against `parent_id` (a `reparentTask` action you'd add
following the optimistic recipe).

**Reorder rides on a fractional rank, not `arrayMove`.** Both reorderable lists carry a
`double precision sort_order` — `items` (subtasks, migration 0018) and `folders` (the sidebar,
0024) — and a drop writes the **midpoint of the two neighbours** it landed between, so one move
is **one** row UPDATE and no sibling is renumbered. The shape is the same in both: a
`lib/dnd/reorder-*.ts` module owning the id encoding and a **pure** `resolve*` function
(jsdom can't drive a drag — this is the unit-test target), gap droppables rendered as
absolutely-positioned children of each row, `TaskDndProvider.onDragEnd` translating the
rendered gap index into the neighbour pair, and an optimistic store action doing the PATCH.
Copy that pipeline for a third list rather than reaching for `SortableContext`.

**A row that is entirely link + buttons has no draggable surface** — the row sensors refuse to
lift from an interactive target (`isInteractiveTarget`). Two ways out:

- **A grip**, when the row is filled by a *link* (dragging must not fight navigation): a sidebar
  folder's sits **outside** the anchor, absolutely positioned over the folder icon, which fades
  out under it on hover; `aria-hidden` and unfocusable.
- **Mark the control as the drag surface**, when its click is an in-page action: spread
  `dragSurfaceProperty` (`lib/dnd/pointer-sensor`) onto it and the guard lets a drag lift from
  there, while a press that never clears the activation distance is still a plain click. A code
  story's card body — a `ClickableCard` button covering nearly the whole card — is the case;
  only the **nearest** interactive ancestor decides, so the card's launch chips still block the
  lift and keep their own clicks.

Either way the drag is pointer-only; the keyboard/touch path is the row menu's "Move up" /
"Move down", or (for a story card) the detail modal's status menu.

**A second module's drags get their own nested `DndContext`, not a prefix.** `TaskDndProvider`
wraps the whole shell, so the Code board's `BoardDndProvider` sits inside it — a draggable
registers with the NEAREST context, which is what keeps board drags and task drags from ever
seeing each other's ids. (Prefixing is for two families sharing ONE context, like folder vs.
task above.)

**One drag context, two families of draggable → prefix the ids.** A folder is already
registered as a droppable under its bare id (drop a task to file it there), so it *drags*
under `__folder__<id>`. `onDragEnd` branches on the prefix before any task logic; anything a
folder drag lands on other than a folder gap is a no-op.

**Never drag an unreconciled item.** A just-captured task carries a `temp-…` id
(`isTempId`, `lib/tree.ts`) until the server reconciles it. PATCHing a temp id 404s. Set
`useSortable({ id, disabled: isTempId(id) })` so optimistic placeholders aren't draggable.

**Everything is `'use client'`.** dnd-kit reads layout (`getBoundingClientRect`) and only runs in
the browser. The `(tasks)` components are already client components; keep the `DndContext` inside
one. There is no SSR concern as long as it lives under `'use client'`.

**Respect reduced motion** (SPEC §5.4, motion skill). The `transition` string from `useSortable`
animates the reorder settle. Drop it under reduced motion:
`const reduce = usePrefersReducedMotion(); style={{ …, transition: reduce ? undefined : transition }}`.

---

## Accessibility

dnd-kit ships **screen-reader announcements by default** (it injects an `aria-live` region
narrating pick-up/move/drop/cancel) and a `KeyboardSensor` — together they cover SPEC §5.4's
keyboard-focus + a11y floor with almost no work. To get them you must:

- Add the `KeyboardSensor` with `sortableKeyboardCoordinates` (table above). Without it, the
  list is mouse-only and fails the a11y floor.
- Spread `{...attributes}` onto the draggable/handle — it carries `role`, `tabIndex`,
  `aria-roledescription`, and `aria-describedby` wiring. Dropping it silently breaks keyboard DnD.
- Customise wording via `DndContext`'s `accessibility={{ announcements, screenReaderInstructions }}`
  only if the defaults read poorly for tasks; otherwise leave them.

---

## Common Pitfalls

- **Never `disabled` a *droppable* you only want to reject a drop on.** A disabled droppable
  leaves collision detection entirely, so releasing the pointer on it makes dnd-kit report the
  **previously-hovered** droppable as `over` — a silent drop onto the wrong target (this is how
  "drop a task back on itself after hovering another → it vanishes under that other task"
  happened). Keep every row a *registered* droppable and decide validity in `onDragEnd`
  (skip self/descendant/completed/temp there), gating only the **highlight** on validity. Also
  guard the mutation against cycles at the store (`reparentTask` no-ops a self/descendant
  target) so a stale `over` can never corrupt the tree. (Disabling a *draggable* — e.g.
  `useSortable({ disabled: isTempId })` — is fine; this is only about droppables.)
- **Drop zones that bracket a list must not reflow it mid-drag.** A zone that grows from 0
  height on drag-start shoves the rows (and the targets you're aiming at) down under the
  cursor. Reserve the **top** zone's height at all times (invisible until needed); let the
  **bottom** zone grow into the empty space below the list, which moves nothing.
- **The `DragOverlay` is sized from the DRAGGABLE node's box, not the activator's.** With a
  handle, `useDraggable`'s `setNodeRef` belongs on the **row** and `setActivatorNodeRef` +
  `{...listeners}` on the handle. Hang the hook off the handle itself and the drag still works —
  but the floating ghost is a ~14px sliver of clipped row, which reads as a rendering bug.
- **Never render the `useSortable` component inside `<DragOverlay>`.** Two mounts share one id →
  `useDraggable` id collision → glitchy drags. Split into a **presentational** row (pure props,
  no hook) rendered in the overlay, and a sortable wrapper that renders the presentational one.
- **`SortableContext items` must exactly match the rendered order and use the same ids** you pass
  to `useSortable`. A mismatch makes items jump to wrong slots or refuse to sort.
- **Listeners on the whole row eat button clicks AND keystrokes.** alfred drags from the whole
  row (no handle), so all three sensors guard the row's controls via `isInteractiveTarget`
  (`lib/dnd/pointer-sensor.ts`): `RowMouseSensor` + `RowTouchSensor` for press, `RowKeyboardSensor`
  for keys. Without the keyboard guard, the `KeyboardSensor` lifts on **Space/Enter** (its default
  start codes) when a keydown bubbles up from a focused control inside the row — so pressing space
  in the inline title `<input>` started a phantom drag and `preventDefault`-ate the typed space,
  collapsing the editor. The custom sensors omit the `activatorNode` check (alfred sets no
  `setActivatorNodeRef`), so the interactive guard is the only thing standing between a control
  and an accidental lift; any new draggable-row controls inherit the protection for free.
- **A portalled overlay rendered inside a row still drags the row.** React events bubble through
  portals to the sensors. `RowTouchSensor` refuses a touch from outside the row's DOM; for the
  mouse and keyboard sensors, stop `mousedown` and `keydown` in a wrapper (`PickerSheet`). **Never
  stop `touchstart`**: React stops it at `body`, the dialog's scroll lock listens on `document`,
  and every swipe in the overlay is cancelled. Test "starts no drag" on a row that can drag (not a
  code root), or it passes with the guard removed.
- **A single `PointerSensor` can't behave differently for mouse vs touch** — its one
  `activationConstraint` applies to every input. A `{ distance: 8 }` threshold is right for a
  mouse but wrong for touch: a scroll swipe crosses 8px instantly, so the sensor activates a drag
  and `preventDefault`s the move — the list becomes un-scrollable by touch. Split into a
  `MouseSensor` (`{ distance: 8 }`) and a `TouchSensor` (`{ delay: 250, tolerance: 5 }` — hold
  ~250ms to lift; move >5px first and the browser scrolls instead). dnd-kit routes each input to
  the sensor listening for it (`mousedown` vs `touchstart`), so a hybrid touchscreen-laptop gets
  the right rule per input with no media-query guessing. Do NOT add `touch-action: none` to the
  row — that disables native scroll, the opposite of the goal. Never leave a sensor with no
  `activationConstraint` at all → every tap starts a drag.
- **`rectIntersection` on a vertical list feels broken** (must fully overlap). Use `closestCenter`
  for lists; reserve `rectIntersection`/`pointerWithin` for dropping onto large zones (folders).
- **Forgetting `if (!over) return;` in `onDragEnd`** throws when the user drops on empty space.
- **Build the transform with `CSS.Transform.toString(transform)`**, not a hand-written
  `translate3d` — dnd-kit's util handles scale/SSR-safety. Import `CSS` from `@dnd-kit/utilities`.
- **Don't mutate `arrayMove`'s input** — it returns a new array; set state with the return value.

---

## Version Gotchas

There are **two dnd-kits**, and search results / training data blend them:

- **Stable (what alfred uses):** `@dnd-kit/core` + `@dnd-kit/sortable` + `@dnd-kit/utilities` +
  `@dnd-kit/modifiers`. Hooks API: `DndContext`, `useSortable`, `SortableContext`, sensors. Mature
  (core v6+), battle-tested, React 19-compatible. Its docs are now labelled **"Legacy"** at
  **docs.dndkit.com** / `dndkit.com/legacy` — *legacy* here means "previous architecture", **not**
  deprecated/unmaintained.
- **The rewrite (alfred does NOT use):** a single `@dnd-kit/react` package (built on
  `@dnd-kit/dom` / `@dnd-kit/abstract`), still **pre-1.0** (0.x). Different API —
  `DragDropProvider`, a redesigned `useSortable`. Its docs are the **default** site at
  **dndkit.com/react**. Do not mix the two; an import from `@dnd-kit/react` is the tell that
  you've drifted onto the wrong line. Revisit it only when it ships a stable 1.0.

If you copy an example, confirm the import paths are the stable packages above.

---

## Testing dnd-kit under alfred's gates

Drag behaviour is verified in the **slow tier** (Storybook test-runner + Playwright, real
Chromium), not unit tests:

- **jsdom can't measure layout** — `getBoundingClientRect` returns all-zeros, so dnd-kit's
  collision detection can't tell where anything is. RTL/Jest drag simulations are unreliable;
  **don't** assert reorder outcomes there. Instead **unit-test the pure logic** (the `arrayMove`
  call, the fractional-rank calc, the "is this a descendant?" guard) extracted into plain
  functions — fast, deterministic, and where the real bugs live.
- **Sortable lists → keyboard sensor in E2E** (deterministic): focus the handle, `Space` to lift,
  `Arrow` keys to move, `Space` to drop. **Spatial drops onto fixed targets (drag-to-folder) →
  pointer drag**, since there's no sortable axis to arrow along. Reliable Playwright recipe:
  `mouse.move` to the handle centre → `mouse.down` → `mouse.move` ~16px (clear the 8px activation
  distance) → `mouse.move` to the target centre `{ steps: 10 }` → `mouse.up`. Wait on a visible
  drop-state marker (e.g. a `data-drop-over` attr the droppable sets when `isOver`) before
  asserting or screenshotting. A throwaway demo-capture spec must be named `*.spec.ts` to match
  Playwright's `testMatch`.
- **A target inside an auto-scrolling container moves out from under the pointer mid-drag.** The
  board's swimlane row is `overflow-x-auto`, and dnd-kit auto-scrolls it while a card is dragged
  near an edge — so a lane measured *before* the glide has shifted by the time the pointer
  arrives, and the drop silently lands on a neighbouring lane. Two rules: **re-measure between
  attempts** inside an `expect(async () => …).toPass()` and assert the SPECIFIC target's own
  marker (`expect(target).toHaveAttribute('data-drop-over', 'true')`) — "some droppable lit up"
  passes while the wrong one is armed — and then **release immediately**, since a
  `waitForTimeout` before `mouse.up` gives auto-scroll time to slide a different target under
  the pointer.
- **A drag fired right after `goto` races hydration under load** (e.g. inside the pre-push
  `check:slow`, which runs the prod build): if React's handlers aren't attached yet, the
  press+move is a **text selection**, not a drag, and silently does nothing. Drags that first
  click something (expand a row) are fine; a bare drag-after-navigation isn't. Make a shared
  `pickUp` helper that **retries the press until the row enters its dragging state** (the
  `opacity-40` it gets while dragged) before gliding to the target.
- **Touch drag in E2E needs real touch events — mouse events won't drive a `TouchSensor`.**
  Set `test.use({ hasTouch: true })` and dispatch via CDP `Input.dispatchTouchEvent`
  (`page.touchscreen` only does a one-shot `tap`); `e2e/support/touch.ts` wraps down/move/up.
  The hold is a real 250ms timer with no DOM signal until it fires, so `page.waitForTimeout(350)`
  past it, then wait on `.opacity-40` (retrying out the hydration race, like the mouse `pickUp`).
  A quick swipe should NOT drag: assert no `.opacity-40` / `[data-drop-over]` after the move. A
  swipe on the task list scrolls the **document** (`document.scrollingElement.scrollTop`); inside a
  sheet or dialog it scrolls that surface's own scroller. Keep touch tests at a desktop-width viewport
  if they need the folder sidebar (it's `hidden md:flex`); `hasTouch` is what matters, not `isMobile`.
- **The `DragOverlay` clones the dragged item's text**, so `getByText(title)` matches **two**
  nodes mid-drag (the row + the floating clone). Capture any bounding boxes you need *before*
  pressing, or scope past the overlay.
- **dnd-kit swallows the click that follows a drop, for 50ms.** On activation its pointer sensor
  adds a capture-phase `click` → `stopPropagation` listener on `document`, and `detach()` only
  removes it 50ms after `mouseup`. Two or three web-first assertions on the dropped row resolve
  well inside that window on a fast machine, so the next click is eaten — the target takes focus
  and nothing else happens, which reads as "the modal never opened" (and passes on slower CI).
  Use `clickAfterDrop` (`e2e/support/drag.ts`), which retries the click until what it should open
  is visible, clicking only while that's still absent so an open dialog is never clicked shut. A
  sleep would also "work"; the retry is what keeps it honest.
- Capture the working interaction as a **demo doc** (create-demo skill) once green — for this visual
  change the evidence is screenshots (inbox handle → mid-drag overlay+highlight → filed), driven
  through the Playwright mock backend; never test-suite output.

---

## What Was Deliberately Left Out

- **The `@dnd-kit/react` rewrite API.** Covered only as the thing to avoid (Version Gotchas).
- **A full nested sortable-tree implementation.** The official tree example
  (`stories/3 - Examples/Tree/SortableTree.tsx` in clauderic/dnd-kit) and the third-party
  `dnd-kit-sortable-tree` wrapper exist; the projection/depth logic is non-trivial and known to
  have perf caveats on large trees. Document the concrete approach here when alfred actually
  builds arbitrary-depth re-nesting (phase it after flat reorder + drag-to-folder).
- **Virtualized lists, 2D grids, multi-axis games.** dnd-kit supports them; alfred's scale
  (hundreds of items, single user) doesn't need them.
- **`@dnd-kit/modifiers` beyond the axis/edge restrictors** and custom collision algorithms — add
  here if a real need arises.

> Source: dnd-kit legacy docs (docs.dndkit.com — DndContext, Sortable preset, collision-detection,
> accessibility) and the clauderic/dnd-kit repo, cross-referenced with alfred's
> `lib/stores/tasks-store.tsx`, `lib/tree.ts`, and `database/migrations/0001_initial_schema.sql`.
