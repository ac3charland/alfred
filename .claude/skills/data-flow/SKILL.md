---
name: data-flow
description: >
  Documents the frontend's data-flow and client-state architecture: database → API →
  context store → components on read, components → store action → API → database on write,
  the optimistic-store pattern with reconcile/rollback, the "fetch-all then filter
  client-side" choice, and when transient UI state belongs in a cross-row coordination
  store (ExpansionProvider / ActiveEditorProvider) vs a row's own useState. Use
  whenever you read, fetch, store, or mutate app data, or decide where state lives —
  "state management", "prop vs context", "coordination store", "optimistic
  update", "reconcile", "rollback", "router.refresh", "useTasks / useFolders".
  Pairs with the supabase, nextjs, and react skills.
---

# Data Flow & State Management (alfred frontend)

> Source: the alfred codebase — `frontend/lib/{data,stores,tree.ts,api-client.ts}`,
> `frontend/app/(tasks)/**`, `frontend/components/tasks/`. This is the project's intended
> architecture; keep it and this skill in sync when it changes.

## Mental Model

Data moves through four layers, the same way for every entity:

```
  READ                                            WRITE
  database                                        component event
    │  (supabase server client)                      │  store action
    ▼                                                 ▼
  lib/data/*  (server-only readers)               optimistic update to the store
    │  returns plain rows                            │  then await…
    ▼                                                 ▼
  Server Component  ── seeds (props) ──▶  CONTEXT STORE  ◀── reconcile / rollback
                                          │                    │  lib/api-client
                                          │ read hooks         ▼
                                          ▼                  route handler ─▶ database
                                       components            (app/api/**)
```

- **The database is the source of truth; the store is an optimistic client cache of it.**
- **Read:** a Server Component calls a `lib/data/*` reader and seeds the result into a
  Context store. Components read from the store via hooks — never fetch, never touch
  Supabase.
- **Write:** a component calls a **store action**. The action applies the change to the
  store immediately, calls `lib/api-client` (→ a route handler → the DB), then **reconciles**
  with the server response or **rolls back** on error. No `router.refresh()`.

The current entities are **folders** (`FoldersProvider`) and **tasks/items**
(`TasksProvider`) — but the layering is the rule; those are just the first two instances.
A new entity follows the same path: a `lib/data` reader, a Context store with optimistic
actions, `lib/api-client` wrappers, and route handlers.

## Where data lives: fetch-all, filter client-side

Both stores are mounted **once at the layout** (`app/(tasks)/layout.tsx`) and **seeded
once** from the server. The tasks store holds the **entire flat `Item[]`** (via
`getAllItems()`); each view (inbox / a folder / completed) is derived **client-side** by
filtering that list and building its tree — see `useScopedTasks(scope)` in
`tasks-store.tsx`, which does `buildTree(items.filter(predicateForScope))`.

This is a deliberate choice for a small, single-user dataset: **one fetch beats per-view
round-trips and per-navigation re-seeding**, and a single seed-once store sidesteps stale
re-seed bugs entirely. A single client view router (`TaskViews`) maps the URL to a `scope`
and renders the matching view from the store, so switching views (inbox / a folder /
completed) is a **client-side History-API URL change, not a per-view server render** — see
the nextjs skill, "Client-side view switching." **Revisit** (scoped/paginated server reads,
or a normalized cache) only when the dataset grows large enough that filtering everything in
memory hurts.

**Code loads open stories up front; finished ones and spec text wait for a screen.** The shell
layout seeds every open story (`factory_state` not done or abandoned — `isFinished`,
`lib/code/finished.ts`). Finished stories are read per scope (one project, or all) by
`useFinishedStories(scopes)`, once per page load; a scope not yet asked for reads as *loading*, so
render placeholders rather than an empty state or a zero. That read only **adds** rows
(`landMissing`), since a held row is at least as fresh. A ticket's spec arrives with its sessions
(`useStorySpec`), an epic's through `useEpicSpec`, cached by `spec_sha`
(`lib/stores/use-code-loads.ts`). So no story or epic row carries `spec_markdown`: the types omit
it, every list and write reply names its columns (`lib/data/code-columns.ts`), and list reads page
past PostgREST's 1000-row cap (`readAllPages`). A Reader document carries its own story fields and
session, so judging it needs no finished story in the store.

**Comms pages its archive.** Its store holds everything above FYI in full but the 60-day shelf a
page at a time, with the shelf's size as a server count — so the re-read above stays ~100 KB, not
megabytes. "Show more" is that same read asked for more rows.

**Big documents seed lazily.** `weekly_plans` rows are ~40 KB of HTML each
and the archive grows by one a week, so seeding them all would inflate *every* page load,
including the ones that never open `/plan`. The layout seeds the **index** (ids + timestamps,
`html` excluded from the select) plus the **latest** document; `WeeklyPlanProvider` pulls an
older one through `GET /api/weekly-plans/[id]` on demand and caches it in a ref keyed by id.
The trigger for this shape is **per-row payload size**, not row count — a table of small rows
still fetches all. The store has no optimistic machinery: nothing in the app writes a plan
(uploads arrive through the keyed ingress endpoint), so it's seeded data plus a read-through
cache. The selection only moves once the document is in hand, so the view never blanks
mid-switch and a failed fetch just toasts.

## Inbox residency: a label is not a move

`folder_id` says where an item *would* land; `dispatched_at` says whether it has actually left
the Inbox — and only a human act writes the second (`lib/tasks/residency.ts` holds the predicate
every view, badge and location label reads). So inside the Inbox the folder / project / epic chips
only **label** (`setFolder`, `setIntendedProject`, `setIntendedEpic`), and **Dispatch** — the row's
⋯ menu for one item, the bulk bar for a selection, both through `dispatchItems` and both gated by
`lib/tasks/dispatch.ts` — is what acts on those labels. Once a row is dispatched its chips are
hidden and **Move to…** (`moveTask`) is its mover: the two surfaces are complementary, so
collapsing them strands one half of the model. A drag onto a sidebar folder (`moveTask`) files a
row from either side. Residency travels with the whole subtree, exactly like `folder_id` — every
write that files rows stamps both on each of them.

**"Is it already there?" reads residency; "is the label unchanged?" reads `folder_id`.** A move's
no-op guard compares the target with `residentFolderId` (`resolveFolderDrop` takes the item for
this) — against raw `folder_id`, an Inbox row can never be filed into the folder it is labelled
with. A label write's no-op (`handleSetFolder`) compares `folder_id`, or clearing a label breaks.

## Realtime: a push channel wherever a Worker is the second writer

Seed-once works because the **only** writer is the user in their own browser — so a table gets a
Realtime subscription exactly when that stops being true. Three do:

- **`code_items`** — the webhook Worker writes a story's `factory_state` when a PR transitions.
  `CodeProvider` applies each UPDATE through `codeItemToStoryPatch` → the reducer's `patchStory`,
  moving the card to its new lane with no reload; an open story the tab doesn't hold is read by id
  and inserted. **Subscribe to the base table, not the
  `v_code_stories` view** — you can't subscribe to a view.
- **`epics`** — the same Worker snapshots a merged epic-refinement spec onto the row. Silent: only
  the Worker-written spec columns are patched, so a local rename in flight is never clobbered.
- **`items`** — the classifier sweep Worker fills an untouched Inbox capture's labels a minute or
  two after it lands. `TasksProvider` runs each UPDATE through the pure
  `classifierVerdictPatch` (`lib/tasks/classification.ts`), which applies a change only when it
  carries a **model verdict** (`classified_provider` non-null) onto a row the tab still holds as
  **unjudged**, and then only the classifier's own columns. Every other write to the table —
  the owner's edits, a claim, a dispatch — echoes down the same stream and is ignored, because
  the tab that made it already applied it optimistically.

`patchStory` / the `patch` reducer are keyed by id and a no-op when absent, so a change for an
unknown/removed row is ignored (Code's unheld open story aside, above); and an echo of the user's own optimistic write re-applies
identical values, so it's **idempotent** — no self-write filtering. The exception is a write
*relative* to server state, whose echo can trail a later click: `priority` (see Priority below). Folders have a single browser
writer and stay pure seed-once.

The shape generalizes: put the "may this payload touch the store?" rule in a **pure function** the
suite gates, not in branches inside the subscription callback.

**Comms polls instead of subscribing — its sources are minutes-granular, so a socket buys almost
nothing.** The split isn't who writes — a Worker writes both groups — it's what a stale view
costs. The three tables above get Realtime not because delivery is instant — the classifier sweep
above still lands a row's verdict a minute or two after it arrives — but because each update is a
narrow patch onto a row the tab already holds (a lane, a spec column, one verdict), so a push
applies it directly with nothing else to reconcile. Comms needs a whole trustworthy VIEW across
four tables (is it loaded, is it fresh) rather than one row's patch, which a full re-read produces
more simply than a channel per table would. Comms' four (`comm_messages`,
`comm_accounts`, `comm_classifier_health`, `comm_verdicts`) are written by a Worker or the Mac
daemon on a 1–3 minute cadence regardless of transport, so nothing there is time-critical at
second granularity, and the machinery a Realtime subscription needs to stay honest (join
bookkeeping, reconnect/backoff handling, a settle debounce) bought seconds of latency at the cost
of a class of bugs review kept finding. `CommsProvider` instead re-reads the whole view
(`GET /api/comms/snapshot`) and **replaces** it on a `setInterval` (`COMMS_POLL_MS`, `lib/comms/live.ts`)
while the tab is visible, plus whenever it may have missed something sooner: the tab returns
(`visibilitychange`, or a bfcache-restored `pageshow`; not `focus`, which a visible tab fires
without having missed anything), the browser comes back `online`, a failed optimistic write
(after releasing its in-flight hold), and "Show more" paging the shelf. Two guards keep the
re-read itself honest: local dispatches made while it is in flight are recorded and replayed over
the snapshot; rows with a write in flight keep their optimistic value. A trigger mid-read runs one
more read after it (a loop — recursion trips `react-hooks/immutability`).

**An outcome the browser can't watch happen** — a re-run the Worker answers minutes later — is
tracked in a ref (nothing renders from it), with the *pending* state derived from the row itself
(`isReclassifyPending`) so a reload and a second tab agree. The poll finds the outcome by asking the
snapshot to `watch` the ids (`seed.watched`): a re-run can move a row onto a shelf page the tab never
loaded. It asks only about writes the server has **acknowledged** — a read that began earlier finds
the row with no request on it, which reads exactly like one already answered.

**Liveness is recency, not an event log.** The store holds only `loaded` (false until the first
successful read, forever if the shell's own seed read failed) and `lastReadAt` (the client's own
clock, captured when a successful read *started*; a failed read moves neither). The view is live
iff `loaded && now - lastReadAt <= COMMS_LIVE_WINDOW_MS` (`isCommsLive`, `lib/comms/live.ts`, ~2
polls + slack), computed by `useCommsLive` (`lib/hooks/use-comms-live.ts`) rather than the queue
view's own coarser, 30s-bucketed `useNow`: a `useSyncExternalStore` whose `subscribe` arms a plain
`setInterval(onChange, 1000)` and whose `getSnapshot` re-derives the boolean from `Date.now()`
every time, so React only re-renders on an actual flip. A deadline `setTimeout` would be more
"precise" on paper but doesn't survive a real sleep/suspend — it's monotonic and doesn't run while
the machine is asleep, so it can fire up to its full delay after a wake — where a 1s re-check is simply due again within
a second of any wake, sleep or not, with no `visibilitychange`/`pageshow` listener needed to catch
that case specially. While not live the header dates the line to `lastReadAt`. A shell whose seed
read failed isn't *loaded* at all — it says it couldn't load and draws no queue (an unread queue is
not an empty one) until a read lands, which it asks for on mount without waiting for the poll
interval.

## Navigation refetch: a per-screen fallback reconcile (ALF-69, ALF-246)

Realtime and Comms'/Reader's foreground-return listeners still miss the case where the tab never
hides or loses focus: an in-app module switch is a client-side `pushState`, so
`visibilitychange`/`focus`/`online` never fire, and a seed-once store would otherwise sit on
stale data until its next scheduled trigger (Tasks and Code have none at all outside this;
Comms' 30s poll and Reader's tab-return listener are the other two). Every module's view-router
(`TaskViews` / `CodeView` / `CommsView` / `ReaderView`) fires a lightweight reconcile keyed on
`usePathname()` (Tasks also keys on the `view` search param — see below) — covering both entry to
the module and every navigation within it, not just once per entry — so a screen the owner lands
on is never staler than the *next* scheduled trigger would have made it anyway. The effect lives
in the view-router, not the provider: the router only mounts while its module is the active one,
so the trigger fires exactly on that module's own navigations, not on every app-wide route change
a provider mounted at the shell would otherwise see.

The reconcile itself stays as narrow as the store's own invariants demand. Code (`refreshStatuses`)
holds heavy optimistic state, so it PATCHES only a small, deliberately-chosen field set (factory
status fields) onto rows already held, never a full replace, and inserts any open story the tab
lacks. The reply holds open stories only, so a held open one it leaves out has finished elsewhere
and is asked for by id. Comms and Reader already reconcile by full snapshot
replace for their other triggers (poll; tab return), so their pathname effect just calls that same
`reconcile`/`refresh` action again — one more trigger source into machinery already built to
coalesce concurrent calls, not new reconciliation logic.

Tasks (`refreshVerdicts`) does both: it PATCHES the classifier verdict's field set onto rows
already held (mirroring Code's narrow patch), AND inserts a row the fetch returns that this store
has never held — a second writer's new item (Comms' "Make Inbox item", a Siri capture) would
otherwise stay invisible until a hard reload, even right after navigating to the Inbox. Two things
make the insert safe:

- **It reads `task_items`, not the raw `items` table.** `GET /api/items` (`getItems` in
  `lib/data/items`) reads the SAME gated-item-excluding view `getAllItems` seeds the store from —
  unconditionally, not opt-in — so the fetch this reconcile inserts from can never hand back a
  story already gated into the Code module (removed from this store on its way out via
  `removeGatedItem`/`settleEpicConversion`).
- **The insert guard is a persistent "ever held" set, not a fetch-scoped snapshot.** A ref
  (`everHeldIdsRef`) accumulates every id this store has ever held since mount and never forgets
  one, synced by its own effect exactly like `tasksRef`. Insert only an id absent from that set. A
  fetch-scoped pair of snapshots (held-at-start, held-at-resolve — which is what the PATCH path's
  own race guard below uses) is NOT enough here: it only proves nothing touched a row WHILE one
  particular fetch was in flight, missing a row this tab deleted or gated away just BEFORE the
  fetch started — such a row is absent from both snapshots, so a fetch-scoped guard alone lets a
  stale read insert it right back. An id that has ever been seen is excluded forever, which closes
  that gap regardless of when the removal happened.

`refreshVerdicts` additionally snapshots the rows it's about to PATCH (a different set of
snapshots from the insert guard above) BEFORE its fetch goes out, not after, and only applies a
fetched row's patch if that row is still reference-equal to the snapshot once the fetch resolves —
otherwise a concurrent optimistic edit (or that edit's rollback) landing mid-flight can be
overwritten by the now-stale fetch. Every reducer move (`patch`/`upsert`/`replace`/`remove`)
replaces a touched row's object identity, so this reference check is a cheap, correct "did
anything touch this row while I was reading it" test — the general shape any per-row
snapshot-then-async-reconcile action needs, not just this one.

**A duplicate can still slip in from the OTHER direction — a concurrent create reconciling to an
id this reconcile just inserted — and that one isn't this action's to guard.** If a create's
optimistic row is still pending when the fetch resolves and inserts the same (not-yet-reconciled)
server row, the create's own reconcile later does `replace(tempId, saved)` — and a naive
`replace` only swaps the temp row's slot, leaving the earlier insert sitting there too. The fix
lives in the shared reducer instead (`keyedReducer`'s `'replace'` case, `reducer-actions.ts`): a
replace that retargets a row's key now drops any OTHER row already holding that key, keeping the
replaced row's own slot (array order/capture order is unaffected). An unchanged-key replace (the
common case, and Reader's own two `replace` sites) is an unaffected fast path. This is a
store-agnostic invariant — "a replace never leaves two rows sharing a key" — not a Tasks-specific
patch, so it lives in the reducer every store shares.

The Tasks/Inbox screen needed one more subtlety: opening the Inbox list is `?view=inbox`, a search
param, not a pathname change (see "Landing / inbox at `/`" below) — so `TaskViews` keys its effect
on `[pathname, view]`, not `pathname` alone, or revealing the list without ever changing pathname
would skip the reconcile.

This is the one sanctioned exception to "never refetch per view" below: it fires on every
navigation within a module, entry included, never on a component re-render with an unchanged key,
and the store — seeded once — stays the view's primary read.

## The deployment gate: old code never renders a newer deployment's data (ALF-297)

A returning tab may be running code older than the server. `deploymentGate` (`lib/deployment`)
asks `GET /api/deployment` on every return and holds server data until it answers: the same id lets
it land, a new one reloads the page. Every way in goes through it:

- **Reads** — `lib/api-client` holds every GET. A raw `fetch` there must use its `read()` helper.
- **Realtime** — wrap each new subscription handler in `deploymentGate.land(() => …)`.
- **Writes pass through**: a reply answers what the owner just did here, and holding it would hang
  the dialog that awaits it. The reload waits for writes in flight instead.

A due reload also waits for typed text. Edited fields are detected from the DOM, so a new form needs
nothing, with two exceptions that must state `data-unsaved={isDirty}` themselves:

- a field that **stays open on its saved text** (task notes, the rubric, a habit day's measured
  value) — without it, the reload is held for as long as the field is on screen;
- a form that **takes a closed field's text into its own state** (the habit sentence's criteria) —
  without it, the reload destroys that text. Any element of the form can carry the attribute.

Give a query field `type="search"` or `role="combobox"` so it doesn't count as a draft.

## A derived status must mirror the query that does the work

Wherever the browser derives "is the Worker keeping up?" from rows it already holds, it is
re-implementing that Worker's worklist — and the two drift in silence, because nothing fails when
they disagree. `classifierStalled` (`lib/comms/health.ts`) counted every unjudged inbound message
while the sweep's `fetchUnjudgedMessages` also filters `cleared_at is null`, so a backfill of
threads the owner had already answered read as a week-long judgment outage. Copy the server
predicate exactly, and say in a comment that it is a copy.

Such an alarm needs a second rule: a queue that is merely long is not a stall. Per-tick caps mean a
real backlog sits past any cadence while the Worker is working perfectly, so gate the alarm on
evidence of **progress** (a completion timestamp inside the window) and date it from the last work
completed — never from when the oldest item arrived, which for anything backfilled is a much older
and unrelated moment.

## Priority: the code module's one global ordering column (ALF-35)

The Backlog, the project board's epic order, and within-lane order all derive from **one**
`code_items.priority` column (a global rank across every project; lower = higher). Don't add a
second ordering source — the board *reflects* priority, it doesn't set it:

- **`useBacklog({ statuses })`** returns every story sorted by `priority`, filtered to the
  `statuses` the caller wants visible (`DEFAULT_BACKLOG_STATUSES` is outstanding-only; pass any
  subset of `ALL_FACTORY_STATES`, empty = empty list); **`useProjectBoard`** sorts each lane/escape bucket by `priority` and
  orders epics by their best (`min(priority)`) story (no-story epics last). All memoized like the
  other selectors.
- **`reorderStory` / `moveStory` / `moveStoryInProject`** are the only client-side writers. Each re-ranks
  on screen at once, then **queues** its RPC in the store. The **view** owns the filter/sort and
  picks the visible neighbour, so `reorderStory` just swaps the pair it's handed (one
  `swap_code_priority` RPC — see the supabase skill).
- **Every priority write is relative to the server's current order** (a swap trades the two
  stories' ranks as the server holds them; a jump lands past the current extreme), while the
  screen has already moved on to later clicks. So the store (ALF-250): sends the queue **one write
  at a time, in click order** — concurrent writes can land in either order, and swaps sharing a
  story don't commute; lands a server `priority` (reply or realtime echo — either order, and ranks
  repeat) only if its **`priority_rev`** is newer than the story's last landed one; and **parks**
  even a newer one while ANY priority write is queued or in flight, landing them together once the
  queue drains — a respace renumbers every story, so landing some while others are held scrambles
  the list. A jump coalesces into a same-story jump waiting at the queue's tail; a failure (or the
  15s request timeout) rolls back that write and everything queued behind it.
  `backlog-priority-sync.test.tsx` fuzzes this against random reply/echo timing.
- **A new/bumped story's "top/bottom of project" is measured over OUTSTANDING stories only**
  (`isBacklogOutstanding` → not `done`/`abandoned`), even though the global rank spans every
  status. A completed story keeps its `priority`, and since new stories stamp ever-lower ranks it
  often holds the project's *numeric* extreme — counting it drags a new/bumped story to the
  whole-Backlog top past other projects' visible work (ALF-120). The midpoint *anchor* still
  ranges over all statuses so the inserted value can't collide with a hidden row. Keep the store
  (`topOfProjectPriority` / `projectMovePriority`) and SQL (`top_of_project_priority` /
  `move_code_priority_in_project`) in lockstep — the optimistic card must sort to the slot the RPC
  reconciles to.
- `codeItemToStoryPatch` carries `priority`, so the realtime `code_items` path patches a
  cross-device reorder (or a server-side respace) into an open tab, through the same parking rule.
- Reorder is a DOM sibling reorder, so it's animated with the FLIP `useFlipList` hook — motion skill.

## Transient UI state: local until a cross-row command needs it

Per-row UI state stays in the row's own `useState` — an input draft, the meta panel, the
title-edit text. It graduates to a tiny Context store **only** when an invariant or command
spans rows and so can't live in any single one. Each such coordination store is mounted in the
layout beside the data stores (`ExpansionProvider` above `TasksProvider` — see the id-remap
invariant), **seeded with no server data**, and split into state + actions
contexts (so actions-only callers don't re-render on every change):

- **`ActiveEditorProvider`** (`lib/stores/active-editor-store.tsx`) — only one inline input
  (a title edit **or** an add-subtask box) may be open across all rows. Rows derive their
  open flag from it (`sameEditor(active, { itemId, kind })`) and call `openEditor` /
  `closeEditor`; opening one closes whatever was open. `closeEditor` only clears when it
  still owns the slot, so a stale close (an async title save resolving *after* another input
  opened) no-ops instead of closing the new input. The compact add-subtask box is additionally
  **focus-scoped** — `CaptureBox` autofocuses on mount and dismisses on focus leaving its form
  — so it can't stay open while the user reaches for anything else: a "close the entry when X
  happens" requirement is usually already satisfied by that, and wants a test pinning the
  invariant rather than a redundant `closeEditor` call.
- **`ExpansionProvider`** (`lib/stores/expansion-store.tsx`) — a row's two child-disclosure
  flags (its subtask tree and its "Show completed" panel) live here, not per-row, because a
  header **"collapse all"** must close every open row at once — a cross-row command no single
  row's state can express. Rows read `subtasks.has(id)` / `completed.has(id)` and call
  `toggleSubtasks` / `expandSubtasks` / `toggleCompleted`; `CollapseAllButton` dispatches
  `collapseAll(viewIds)` **scoped to its view**, so collapsing one view leaves others intact.
  Corollary: scope each action to what the store flag actually controls — an action that only
  opens the meta panel (editing a parent's due date/notes) must **not** also expand its
  subtree, since the panel renders as a sibling of the tree, not inside it.

- **`InboxSelectionProvider`** (`lib/stores/inbox-selection-store.tsx`) — the Inbox's
  multi-edit mode: an `active` flag plus the set of selected root ids, which the bulk action
  bar reads whole and "Done"/Esc clears for every row at once. `prune(validIds)` drops ids that
  have left the Inbox, returning the SAME set when nothing changed so the sync effect can't loop.
- **`DepartingItemsProvider`** (`lib/stores/departing-items-store.tsx`) — which rows are
  currently playing their exit, so a bulk action can animate them out before the mutation that
  removes them runs. See the `motion` skill's bulk-departure pattern.

Reach for a coordination store only for a genuine cross-row invariant or command — not to
hoist ordinary local state. **Consuming one needs no explanatory comment:** reading a store's
flags and calling its actions is the documented norm (this skill is its single source of
truth), so an inline note restating "expansion is a cross-row store, read from the provider"
is just noise — delete it. Comment only a genuinely non-obvious *local* decision, never the
pattern itself.

## Decision Tree

```
Read data in a component?            → a store read hook (useTasks/useScopedTasks/useFolders).
                                       Never fetch or create a supabase client in a component.
Read data in a Server Component?     → call a lib/data/* reader (server-only). Never inline supabase.from(...).
Mutate data?                         → call a store action (optimistic + reconcile). Never call api-client
                                       directly or router.refresh() after a mutation.
Derive a filtered view of a store?   → a selector hook (e.g. useScopedTasks) with useMemo. Don't refetch.
New read?                            → add a lib/data/* function; seed it into the store at the layout.
New write?                           → 1) route handler under app/api/**  2) lib/api-client wrapper
                                       3) optimistic store action (recipe below)  4) call it from the component.
Auth (login)?                        → the ONE exception: components/auth/login-form.tsx uses the browser
                                       supabase client directly.
```

## The Optimistic Mutation Recipe (reusable)

Every store action follows the same shape — use it for a new mutation **or when
refactoring a hard-refresh one**. Stores hold flat arrays; the pure helpers live in
`lib/tree.ts` (`buildTree`, `collectSubtree`, `makeOptimisticItem`). A small reducer
exposes five moves: `insert`, `replace` (swap one by id, deduping if the incoming item's own key
already exists elsewhere — see "Navigation refetch" above), `patch` (merge into a set of
ids — single edit or cascade), `upsert` (replace present + add missing), `remove`.

1. **Capture** the rows you're about to change for rollback — read the latest state from a
   ref (`tasksRef.current`). For a subtree op, `collectSubtree(items, rootId)` returns the
   affected rows.
2. **Apply the optimistic change** synchronously (`insert` a `makeOptimisticItem` placeholder
   / `patch` the ids / `remove` them).
3. `await` the **`lib/api-client`** call.
4. On success, **reconcile**: `upsert` the returned row(s) — swaps client values for
   server-canonical ones (and `replace` a temp id for the saved id on create).
5. On failure, **roll back**: `upsert` the captured rows (re-applies the originals, re-adding
   any that were removed), **fire an error toast** (below), and **re-throw** so the caller can
   still react (keep an edit form open, reset a draft). A call site with nothing to add wraps
   the action as `void settle(action(...))` (`lib/settle`).

Reference: `tasks-store.tsx` (`addTask`/`completeTask`/`updateTask`/`moveTask`/`deleteTask`)
and `folders-store.tsx`. Views update because the **selector filters the changed list** —
completing a task flips its `status`, so it drops out of the active views automatically.

The shared `runOptimisticMutation` helper (`lib/stores/optimistic-mutation.ts`) owns this
try/await/catch sequencing; an action passes `optimistic` / `apiCall` / `reconcile` /
`rollback` (and an optional `onError`) closures (omit `reconcile` for a delete — its rows are
already gone). The
**capture for rollback** stays the action's own, before the call, and picks the lightest of
three strategies for *what* it restores:

- **Full-row** (`upsert([prev])`) — the row touches many fields or is created/removed whole:
  capture the entire prior row(s) and re-apply them. Use for create (`remove` the temp on
  fail), complete/move/delete a subtree (`upsert` the captured `collectSubtree` rows), and a
  single multi-field edit (`updateTask`).
- **Selective-field** (`patch` the captured fields) — only one or two named fields change and
  the rest of the row may have moved on: capture just those fields and patch them back, so a
  stale rollback can't clobber an unrelated concurrent edit. Use for `code-store`'s
  `updateEpic` / `updateStoryTitle` / state transition.
- **Position-aware** (`insertAt(prev, index)`) — order matters and the op removes a row:
  capture the row **and its index**, and restore it at that slot, not appended. Use for
  `folders-store`'s `removeFolder`.

### Centralized error toast on rollback

A failed write must **tell the user it failed** — never snap back silently. So the rollback
path also fires **one error toast, from the store**, not from each component `catch`: pass
`runOptimisticMutation` an `onError: () => notifyError(message)` (it runs after `rollback`,
before the re-throw, and **only** for an API rejection — not a `reconcile` throw or a pre-call
guard throw). Manual `try/catch` actions (`code-store`'s `createProject`/`createEpic`) call it
in the `catch` after the rollback dispatch. Use a short, human-readable message
(`Couldn't save changes`) — **never `error.message`**, which leaks the HTTP status + response
body. The re-throw stays, so component-local UI reset (a title draft, `isConfirming`) is
unaffected. A client-only action with no API call (`tasks-store.removeGatedItem`) fires no
toast.

For this to work `ToastProvider` is mounted **above** the store providers — it is the
**outermost** provider in the shell layout (`app/(shell)/layout.tsx`), so the stores can reach
`useToastActions()`. **Stores sit above `ToastProvider` unless it's lifted**, so a store calling
it would otherwise throw "must be used within a ToastProvider". Each provider captures
`showToast` through an effect-synced ref (`showToastRef`, like `tasksRef`) so the stable (`[]`)
action closures can fire it without it becoming a memo dep.

### Non-negotiable invariants

- **Reconcile/patch is a no-op for ids not in the store** — the race rule: an out-of-order
  reconcile can't resurrect a row a later action removed. Roll back **per-id** (capture the
  affected rows), never with a whole-store snapshot.
- **A create's reconcile changes the row's id, so carry any id-keyed UI state with it.**
  `replace` swaps the temp id for the server's, orphaning every coordination-store flag held on
  the old one — the surface it drove then closes on its own, mid-interaction (ALF-199: a detail
  panel opened while the write was still in flight). `addTask` calls the expansion store's
  `remapId(temp, saved)` in its reconcile, which is why `ExpansionProvider` is lifted above
  `TasksProvider` and read through an effect-synced ref, exactly as `ToastProvider` is.
- **Split state and actions into two contexts.** Actions are memoized (`useMemo([])`) and
  stable, so mutate-only components don't re-render when the data changes.
- **Read latest state for rollback via a `useEffect`-synced ref**, never a render-body write
  (`react-hooks/refs` forbids `ref.current = x` during render).
- **Seed once at the layout; no key, no prop-sync effect.** The provider is the session
  source of truth (single-user; a hard reload re-seeds). A prop-sync effect or a remount `key`
  would wipe optimistic state on navigation. (A store may additionally patch itself from Realtime for
  out-of-band Worker writes and still seed once — see "Realtime: a push channel wherever a Worker
  is the second writer".)
- **A debounced write inside a closable surface must be flushed on unmount.**
  `useDebouncedCallback` cancels its pending timer when the component unmounts, so a change made
  in a popover or dialog and closed on top of (tap a checkbox, press Escape) is silently dropped.
  Keep the owed value in a ref and fire it from a cleanup effect: closing the surface is not a
  reason to lose what the owner just recorded.
- **Selector hooks memoize on the store + scope fields** (`useMemo([items, scopeType,
  folderId])`), and take a small, serializable scope (`TaskViews` builds it from the URL).

## Common Pitfalls (the anti-patterns this design removes)

- **Never let the database default a calendar-date column the user experiences as "today".**
  Postgres `current_date` (and the E2E mock's `toISOString().slice(0, 10)`) is the UTC day, which
  after 7pm Central is tomorrow — so a habit created in the evening reconciled to one that "starts
  tomorrow" and counted nothing today. The store already knows the browser's day (`todayIn(zone)`);
  send it in the create payload, as `addHabit` does with `started_on`.
- **Never create a supabase client in a component** (except auth in `login-form.tsx`).
- **Never inline `supabase.from('…')` in a Server Component** — add/clarify a `lib/data/*`
  reader.
- **Never call `lib/api-client` from a component or `router.refresh()` after a mutation** —
  route through a store action so the change is optimistic and reconciles locally. A
  `router.refresh()` in a mutation handler is a refactor target.
- **Never prop-drill entity lists or refetch per view.** Read the store and derive with a
  selector — the one sanctioned exception is the per-module navigation reconcile above, which
  fires on every navigation within a module, not on a component re-render with an unchanged key.
- **Never fake optimism with a local `dismissed`/`isPending` flag** to hide a row mid-flight
  — change the data; the filtered view updates, and a rollback brings it back.
- **Never `await` the mutation before closing a local edit UI.** An inline editor that
  replaces the displayed value (the title / due-date / notes input) must flip its
  editing flag off **synchronously, before** the `await` — otherwise the input hangs
  open for the whole round-trip and the optimistic value never shows through, so the edit
  looks non-optimistic. On failure, the store's rollback reverts the displayed value;
  don't keep the editor open to retry. (See `handleSaveTitle`/`handleSaveDueDate` in
  `task-row.tsx`.)
- **Never mirror store data in ad-hoc `useState`.** Local state is only for transient UI
  with no cross-row reach (an input draft, the meta panel) — a flag a header command must
  touch (row expansion) belongs in a coordination store, not per-row state.
- **Never key a stable per-entity attribute off a display-ordered list.** A value meant to
  stick to an entity (a project's colour from its palette slot — ALF-50) must be derived from
  a **stable** order (creation order, `useProjects()`), not a view selector whose order is
  dynamic (`useRankedProjects()` re-sorts by live priority). Keying colour off the ranked list
  would reshuffle every project's colour as work re-ranks. Take the display order from the
  selector and the identity-derived attribute from the stable list — they're different reads.

## File Map

- `frontend/lib/data/{folders,items}.ts` — server-only readers (`getFolders`, `getAllItems`).
- `frontend/lib/stores/{folders-store,tasks-store}.tsx` — Context stores, optimistic actions,
  and selector hooks (`useScopedTasks`).
- `frontend/lib/stores/{active-editor-store,expansion-store}.tsx` — server-data-free cross-row
  coordination stores (which input is open; which rows are expanded). `CollapseAllButton` is
  the per-view collapse-all control that dispatches `collapseAll(viewIds)`.
- `frontend/lib/tree.ts` — pure helpers: `buildTree`, `collectSubtree`, `getDescendantIds`,
  `makeOptimisticItem`.
- `frontend/lib/tasks/{residency,dispatch}.ts` — the pure Inbox rules: who lives where, and what
  each surface's Dispatch may send (`dispatchReadiness` for the bulk bar, `rowDispatchAction` for
  the row menu).
- `frontend/lib/api-client.ts` — typed `fetch` wrappers over the `app/api/**` route handlers.
- `frontend/app/api/**/route.ts` — the HTTP write boundary (auth + validation + Supabase).
- `frontend/app/(tasks)/layout.tsx` — fetches folders + all items once, mounts both stores.
- `frontend/app/(tasks)/{page,completed/page,folders/[id]/page}.tsx` — thin shells; each renders
  the `TaskViews` client view router (so a hard load / deep link resolves the right view).
- `frontend/components/tasks/{task-views,folder-view,completed-view}.tsx` — the URL→view router
  and the per-view components, all reading from the stores.
- `frontend/components/tasks/view-link.tsx` — `ViewLink`, the History-API anchor that switches
  views client-side (see the nextjs skill).
- `frontend/lib/test-utils.tsx` — `renderWithProviders({ folders, tasks })` for store-reading
  component tests.

## What's Deliberately Left Out

- **Realtime beyond a Worker's own writes.** Only `code_items`, `epics` and `items` are
  subscribed, and the `items` stream applies classifier verdicts alone. Folders and `projects`
  stay seed-once, and live cross-device INSERT/DELETE sync is not built.
- **A third-party state library (Zustand/Jotai/Redux/react-query) and a normalized cache.**
  Context + `useReducer` + flat arrays + `buildTree` cover the need with zero deps at this
  scale. `useSyncExternalStore` is the integration seam if an external store is ever adopted.
- **Mutations from Server Components (Server Actions).** Writes go through `lib/api-client` →
  route handlers so the same endpoints serve external ingress (e.g. Siri) and the client.
