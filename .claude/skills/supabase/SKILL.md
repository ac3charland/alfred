---
name: supabase
description: >
  Covers Supabase: querying or mutating the items/folders
  tables, Auth (login, session, getUser), RLS policies in SQL migrations, creating
  the Supabase client in Next.js Server Components / Route Handlers / middleware /
  browser components, generating TypeScript types, and recursive CTE queries for the
  subtask tree. Use on any import from @supabase/supabase-js or @supabase/ssr, any
  reference to the items or folders tables, or any mention of RLS, auth.uid(), the
  service_role key, the anon key, or Supabase env vars.
---

# Supabase Skill — alfred project

> Sources used in this skill:
> - Supabase JS SDK README (github.com/supabase/supabase-js, confirmed June 2026)
> - Supabase @supabase/ssr README (github.com/supabase/ssr, confirmed June 2026)
> - Supabase RLS AI prompt (github.com/supabase/supabase/examples/prompts/database-rls-policies.md)
> - Supabase gen types docs (supabase.com/docs/guides/api/rest/generating-types)
> - Supabase API key security docs (supabase.com/docs/guides/getting-started/api-keys)
> - PostgreSQL docs 18: §7.8 WITH Queries (postgresql.org/docs/current/queries-with.html)
> - Supabase auth-helpers deprecation notice (github.com/supabase/auth-helpers/DEPRECATED.md, April 2024)
> - VibeAppScanner service_role exposure report (vibeappscanner.com, January 2026)
> - Supabase first-party agent skill `supabase/agent-skills` (skills.sh, v0.1.2 — security
>   checklist, Data-API-exposure principle, and CLI/changelog operating rules folded in here)

---

## Contents

**This file**

- [Mental Model](#mental-model)
- [Decision Tree](#decision-tree)
- [Plain-English → Pattern Table](#plain-english--pattern-table)
- [Auth Lifecycle (onAuthStateChange)](#auth-lifecycle-onauthstatechange)
- [Common Pitfalls](#common-pitfalls)
- [Version Gotchas](#version-gotchas)
- [What Was Deliberately Left Out](#what-was-deliberately-left-out)
- [Quick Reference: Project Env Vars](#quick-reference-project-env-vars)

**Bundled resources**

- **references/**
  - [recursive-subtasks.md](./references/recursive-subtasks.md) — the `WITH RECURSIVE` CTE for a task's subtree
  - [rls-policies.md](./references/rls-policies.md) — full RLS policy templates

## Mental Model

Supabase is a Postgres-first backend-as-a-service. Every data operation goes through **PostgREST**, a REST layer that translates the supabase-js fluent API into SQL. Auth tokens are JWTs issued by the **GoTrue** auth server; those tokens flow through HTTP cookies (server-side) or localStorage (browser), and Postgres's `auth.uid()` function reads the JWT claim to enforce row-level security.

The most important mental model for alfred: **there is one Supabase project, one authenticated user, and RLS is the policy layer between the anon/authenticated JWT and your data.** The client SDK never executes SQL directly — it builds a PostgREST HTTP request. The only way to run arbitrary SQL (including recursive CTEs) is via `supabase.rpc()` calling a Postgres function, or via the Supabase CLI/migrations.

**The three-client model (Next.js App Router):**

```
Browser component  → createBrowserClient()   reads/writes cookies via JS
Server Component   → createServerClient()    reads cookies (can't set — read-only)
Middleware         → createServerClient()    reads AND sets cookies (refresh tokens here)
```

Server Components cannot write cookies, which means they cannot refresh expired access tokens. The middleware client is the only place token refresh is reliable — it runs before every render and writes the updated token cookie to the response. Without middleware doing `await supabase.auth.getUser()`, sessions silently expire for server-rendered pages.

**Key asymmetry:** `getUser()` makes a network round-trip to the Auth server and returns a verified user record. `getSession()` reads the JWT from local storage/cookies without re-validating against the server. **On the server, always use `getUser()`.** On the browser, `getSession()` is acceptable for UI state but not for authorization decisions.

---

## Decision Tree

**Which client to create?**

- Writing a `'use client'` component → `createBrowserClient()` from `@supabase/ssr`
- Writing an `async` Server Component or Server Action → `createServerClient()` with `cookies()` from `next/headers`
- Writing `middleware.ts` → `createServerClient()` with `request.cookies` / `response.cookies`
- Writing a Route Handler (`app/api/...`) → `createServerClient()` with `cookies()` (same as Server Component pattern)

**Which key to use?**

- Any client that runs in or can be reached from the browser → **anon key** (`NEXT_PUBLIC_SUPABASE_ANON_KEY`). Pair with RLS.
- Server-only admin work that must bypass RLS (e.g., a cron job, a migration seed script) → **service_role key** (`SUPABASE_SERVICE_ROLE_KEY`). Keep in server-only env var — never `NEXT_PUBLIC_`.

**Anon key + RLS vs service_role key?**

- Default everywhere → anon key + RLS. This is the only browser-safe path.
- The service_role key bypasses ALL RLS and grants full table access. It belongs only in server-side contexts that are never serialized to the client.

**Need to query a subtask tree to arbitrary depth?**

- JS-side recursive fetching (N+1 queries) → never
- Recursive CTE via a Postgres function, called with `supabase.rpc()` → correct approach

---

## Plain-English → Pattern Table

| When you need to... | Pattern | Key things to know |
|---|---|---|
| Fetch all items in the Inbox (no folder) | `supabase.from('items').select('*').is('folder_id', null).eq('status', 'active').order('created_at', { ascending: false })` | `.is('folder_id', null)` for NULL check — never `.eq('folder_id', null)`. `.eq()` on a null column returns zero rows. |
| Fetch items in a specific folder | `supabase.from('items').select('*').eq('folder_id', folderId).order('created_at', { ascending: false })` | `folderId` must be a valid UUID string. PostgREST coerces the string to `uuid` type. |
| Fetch a single item by id | `supabase.from('items').select('*').eq('id', id).single()` | `.single()` throws if 0 or 2+ rows match. Use `.maybeSingle()` when the row might not exist (returns `null` data instead of error). |
| Complete a task (update status + timestamp) | `supabase.from('items').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', id).select().single()` | `.update()` does NOT return data by default in v2 — chain `.select()` to get the updated row back. Always add a filter (`.eq('id', id)`) or you update every row. |
| Insert a new item/task | `supabase.from('items').insert({ title, item_type: 'task', status: 'active', folder_id: folderId ?? null }).select().single()` | Same as update: `.insert()` returns `{ data: null }` without `.select()`. `folder_id: null` places it in Inbox. |
| Upsert (insert or update by id) | `supabase.from('items').upsert({ id, ...fields }).select().single()` | Upsert matches on the primary key by default. Add `.select()` to get the resulting row. |
| Delete an item | `supabase.from('items').delete().eq('id', id)` | Delete returns `{ data: null, error }` — no rows returned unless you chain `.select()`. Always filter or you delete all rows (RLS may save you, but don't rely on it). |
| Get a task's full subtask tree (arbitrary depth) | Create a Postgres function using `WITH RECURSIVE`, call via `supabase.rpc('get_subtree', { root_id: id })` | See `references/recursive-subtasks.md` for the full SQL. PostgREST can't express recursive queries natively — you must use `rpc()`. |
| Require a logged-in user before returning data (server) | `const { data: { user } } = await supabase.auth.getUser()` then check `if (!user) redirect('/login')` | Use `getUser()` not `getSession()` on the server. `getSession()` does not validate the JWT against the Auth server and must not be used for authorization. |
| Get the current user in a browser component | `supabase.auth.getSession()` for UI state; `supabase.auth.onAuthStateChange()` to keep UI in sync | On the browser, `getSession()` is fine for display. For any server-side data authorization, rely on middleware + server `getUser()`. |
| Sign in with email (single-user app) | `supabase.auth.signInWithPassword({ email, password })` | Returns `{ data: { user, session }, error }`. The session cookie is set automatically by the browser client. |
| Sign out | `supabase.auth.signOut()` | Clears local session and broadcasts `SIGNED_OUT` to `onAuthStateChange` listeners. |
| Create an RLS policy (SQL migration) | `ALTER TABLE items ENABLE ROW LEVEL SECURITY; CREATE POLICY "owner access" ON items FOR ALL TO authenticated USING ((select auth.uid()) = user_id);` | Wrap `auth.uid()` in a `SELECT` subexpression — Postgres caches the result per statement (significant perf win). See `references/rls-policies.md` for full policy patterns. |
| Generate TypeScript types from schema | `npx supabase gen types typescript --project-id "$PROJECT_REF" --schema public > src/database.types.ts` then `createClient<Database>(url, key)` | Run after every migration. Use `Tables<'items'>`, `Enums<'item_type'>` helpers from the generated file rather than accessing the nested `Database['public']['Tables']['items']['Row']` type directly. |
| Push live row changes to an open browser | `const channel = supabase.channel('code_items').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'code_items' }, handler)`, then `joinWhenAuthenticated(supabase.realtime, () => channel.subscribe())` (`lib/supabase/realtime.ts`); tear down with its returned cancel + `removeChannel(channel)` | **Never `.subscribe()` straight from a mount effect.** The join payload freezes at `.subscribe()`, before the browser client has read the session, so the channel joins as `anon` — which `to authenticated` RLS silently filters to nothing — and supabase-js never re-sends the token because it hasn't *changed*: a store that looks live and never updates until the JWT rotates (ALF-258). Diagnose in prod: `select entity::regclass, claims_role from realtime.subscription` (Management API) shows any `anon` joins. Every `createClient` double must expose `realtime: { setAuth: () => Promise.resolve() }`; hold the token back in a test with `holdRealtimeAuth` (`lib/supabase/hold-realtime-auth.ts`). Realtime exists in alfred wherever a **Worker is a second, non-browser writer**: `code_items` (`factory_state`), `epics` (the epic-spec snapshot) and `items` (the classifier sweep's verdicts). **Subscribe to the base table, not the `v_code_stories` view** (you can't subscribe to a view). Add each table to the `supabase_realtime` publication in a migration; the existing `using (true)` policy governs the stream. The stream carries **every** write to the table, so a table the browser also writes needs a guard deciding which payloads may touch the store (`classifierVerdictPatch` for `items`). **`payload.new` is not the whole row:** an UPDATE's unchanged TOASTed columns (over ~2 KB — a spec snapshot) arrive *absent*, not null, so pass a patch built from it through `deliveredColumns` (`lib/supabase/realtime.ts`) or `undefined` overwrites the held value (ALF-277: the open modal's `spec.trim()` took the page down). With that, re-applying an echo of your own optimistic write is idempotent — no self-write filter — unless the write is *relative* to server state (a priority swap or jump): its echo can trail a later click, so see the data-flow skill's Priority section. **One channel per table** — and the jest double for `createClient` must key its captured handler by `filter.table`, or the second subscription silently overwrites the first and the earlier table's tests emit into the wrong handler. Comms mirrors four tables but polls a snapshot route instead of subscribing to any of them — its sources are minutes-granular, so a socket wasn't worth the machinery; see the data-flow skill. |
| Reorder rows by a single global rank (the Backlog, ALF-35) | A `priority` column defaulted from a **global** `create sequence code_priority_seq` under a `unique (priority) deferrable initially immediate` **constraint**; swap two rows in a `security invoker` RPC (`swap_code_priority`) with **one** `update … set priority = case ref when p_a then b_pri else a_pri end where ref in (p_a, p_b)`. | A *global* order needs **one** sequence, **not** the per-project `next_code_ref` (which would collide across projects). New stories land at the top of their project (`top_of_project_priority`); the column default (`nextval`) is only a fallback. `security invoker` keeps RLS applying, matching the 0002/0004 RPCs. The one-statement swap needs the deferrable constraint — see the pitfall below. **Never route a Realtime-published row through a transient value** (a parking sentinel, a two-step rewrite): the stream broadcasts every row change, so open tabs see the intermediate rank (ALF-250: the nudged story flashed to the top of every Backlog). The one exception left is `move_code_priority_in_project`'s rare respace pass, which writes the moved story twice and replies with every row it renumbered (the store parks every server rank while a write is pending and the reply carries every renumbered one, so a tab never sits on two rank scales; from rows the jump didn't move it takes only the rank). A relative RPC (a swap) must also lock its rows (`for update`, in a fixed order) **before** reading the values it acts on, or a concurrent write commits in between and is overwritten. |

---

## Auth Lifecycle (onAuthStateChange)

`supabase.auth.onAuthStateChange` fires in the browser on every auth event. The subscription must be cleaned up to prevent memory leaks in React.

```typescript
useEffect(() => {
  const { data: { subscription } } = supabase.auth.onAuthStateChange(
    (event, session) => {
      // event: 'SIGNED_IN' | 'SIGNED_OUT' | 'TOKEN_REFRESHED' | 'USER_UPDATED' | 'PASSWORD_RECOVERY'
      if (event === 'SIGNED_OUT') router.push('/login')
    }
  )
  return () => subscription.unsubscribe()
}, [])
```

**Guarantee rules:**
- `SIGNED_IN` fires on initial load if a session cookie exists, and after `signInWithPassword` succeeds.
- `TOKEN_REFRESHED` fires when the access token is refreshed automatically. The browser client handles refresh automatically — you do not need to call `getUser()` in response to this event just to re-render.
- `SIGNED_OUT` fires after `signOut()` and after a refresh token is invalidated server-side.
- The `session` argument in the callback comes from local storage and is **not server-validated** — do not use it for authorization decisions in the handler.
- For alfred (single-user), a simple pattern is: on `SIGNED_OUT` redirect to `/login`; on `SIGNED_IN` redirect to `/`. No complex role logic needed.

---

## Common Pitfalls

- **Never use `.eq('column', null)` to find NULL rows.** PostgREST maps `eq` to `= null` which always returns zero rows. Always use `.is('column', null)`.

- **Never expose `SUPABASE_SERVICE_ROLE_KEY` as a `NEXT_PUBLIC_` variable.** It bypasses all RLS and grants full database control to anyone who can read your client bundle. 11% of public Supabase apps have been found to have this key exposed (VibeAppScanner, January 2026). Use it only in server-only env vars.

- **Always add `.select()` after `.insert()`, `.update()`, and `.upsert()` if you need the row back.** In supabase-js v2 these methods return `{ data: null }` by default — no row data unless you chain `.select()`.

- **Always add a `.eq()` (or other filter) to `.update()` and `.delete()`.** Without a filter, the operation targets every row in the table. RLS may partially protect you, but a missing filter is a correctness bug, not a security feature.

- **PostgREST caps rows per response and TRUNCATES SILENTLY — `.limit(50_000)` does not lift it.** The cap is the project's *Max rows* setting (1000 by default) and a capped read returns a short array with no error, so a caller reading a growing table (habit entries, any per-day log) starts quietly losing the oldest rows. Page with `.range(offset, offset + PAGE_SIZE - 1)` until a page comes back shorter than `PAGE_SIZE`, under an order that is a **total** order (`.order('habit_id').order('entry_date')`) — without one, two pages can return the same row and never return another. Bound the loop and return an **error** when it doesn't terminate; a truncated history reads downstream as a shrinking streak/total, which is worse than a failure. (`lib/data/habits.ts`'s `readAllEntries` is the pattern.)

- **A bulk insert's rows must all carry the SAME keys, and `JSON.stringify` silently drops `undefined` ones.** PostgREST refuses a mixed-shape array with `400 PGRST102: All object keys must match` — and it rejects the **whole batch**, so one odd row loses every message beside it. A row object with an optional field spelled `field: value_or_undefined` looks uniform in the source and isn't on the wire, so the failure tracks the *data*: a uniform batch passes and a mixed one dies, which reads like an intermittent outage. Send absent optionals as an explicit JSON null (`value ?? JSON_NULL`, where `const JSON_NULL: unknown = JSON.parse('null')` satisfies `unicorn/no-null`). Assert it by comparing the key **sets** of two rows whose optionals differ — a fixture where every row is fully populated cannot catch this.

- **`Prefer: count=exact` REPLACES `return=representation`, not adds to it — PostgREST's `Prefer` header is single-valued.** Sending both hands back every matching row, which defeats the point of a count. Pair `count=exact` with `Range: 0-0` so the response is one row plus a `Content-Range` total (`0-0/29` → 29, `*/0` → 0 for an empty table), and throw when the header is missing or unparsable — a count that silently reads 0 is "unlimited" to a caller using it as a spend cap. (`workers/src/reader/store.ts` `countRows`.)

- **A `URLSearchParams`-percent-encoded PostgREST `or=(…)` disjunction is correct, not a bug to fix.** The parens, commas and colons ride inside one query-parameter VALUE, and the server decodes it before parsing — so a test asserting the built URL has to `decodeURIComponent` it before comparing. (`workers/src/reader/worklist.ts`, its test.)

- **`col=not.in.(…)` and `col=neq.x` silently drop every row where `col` is NULL.** PostgREST compiles them to `NOT (col IN …)` / `col <> x`, which is NULL — not true — for a NULL `col`, so an exclusion aimed at a few values also filters out every row that never uses the column, with no error. Spell it NULL-inclusively: `or=(col.is.null,col.eq.x)`. A query record holds only one `or` key, so when it is taken, nest the second disjunction as `and=(or(…))`. (`workers/src/reader/worklist.ts` `fetchRetries`.)

- **Never run recursive subtask queries in a JS loop.** Fetching children level-by-level results in N+1 queries. Use a `WITH RECURSIVE` CTE in a Postgres function and call it via `supabase.rpc()`.

- **A `check` constraint over an array must use `cardinality()`, not `array_length(col, 1)`.**
  `array_length` returns **NULL** for an empty array, and a check constraint evaluating to NULL is
  SATISFIED — so `check (array_length(days, 1) >= 1)` accepts `'{}'` silently. `cardinality(days) >= 1`
  returns 0 and rejects it. Only the real-Postgres integration suite catches this; the JS mock can't.

- **Reading a view that returns a known-non-null row shape? Override the generated type with `.overrideTypes<Row[]>()`.** Postgres views carry no NOT NULL metadata, so `supabase gen types` types **every** view column as nullable — even a `select t.*` passthrough view whose rows are always full table rows. The result is a cryptic `Type 'string | null' is not assignable to type 'string'` on assignment to the table's `Row` type. Chain `.overrideTypes<Item[]>()` **after** the terminal builder method (e.g. `.order(...)`), not before — it's a type-only passthrough. (alfred's `task_items` view reads this way; see `lib/data/items.ts`.) Note `.overrideTypes` only fixes the **query result**; the shared alias for the view row (e.g. `CodeStory = Views['v_code_stories']['Row']`) stays all-nullable, so code consuming that alias (store actions, components) must still coalesce/narrow before passing a field to a `string`-typed param or template literal — else the same `string | null` error resurfaces away from the query. **Under `lib/api/supabase-route-double.ts`, `.overrideTypes()` has to be the last chain call BEFORE the terminal** (`.single()` / `.maybeSingle()` / a bare `await`) — real postgrest-js accepts it after those too, but the double's terminal methods resolve to a plain `Promise` with no builder methods hung off it, so chaining anything after one throws `TypeError: ….overrideTypes is not a function`. Add a missing filter method to `TableChain` the same way `.not()` was added for `reader.ts`'s `.not('archived_at', 'is', null)` — one `jest.fn(self)` line. (`frontend/lib/data/reader.ts`; `frontend/lib/api/supabase-route-double.ts`.)

- **Always use `await supabase.auth.getUser()` in middleware** (not `getSession()`). The middleware is where the access token is refreshed. Calling `getSession()` in middleware skips the refresh, causing Server Components to receive a stale or expired token.

- **Never mix `@supabase/auth-helpers-nextjs` and `@supabase/ssr` in the same project.** The auth-helpers package is deprecated (April 2024) and the two packages conflict on session state. If you see `createClientComponentClient` or `createServerComponentClient` in the codebase, those are the old API — migrate to `createBrowserClient` / `createServerClient`.

- **The `cookies()` import from `next/headers` is async in Next.js 15+.** Always `await cookies()` before passing to `createServerClient`. Forgetting the await causes a runtime error.

- **RLS `UPDATE` policies need both `USING` (which rows can be seen) and `WITH CHECK` (what the updated row must satisfy).** A policy with only `USING` allows reading the row but may silently fail writes that would move a row out of the policy's scope.

- **`create or replace view` can only APPEND columns — never reorder, retype, rename, or drop them.** To add a column to an existing view (e.g. `priority` on `v_code_stories`), put the new column at the **end** of the select list; anything else errors with `cannot change name/type of view column`. Drop-and-recreate only when you must restructure.

- **`drop view` also drops the view's GRANTs — a bare `create view` starts with none, so you MUST re-grant SELECT in the same migration.** `create or replace` preserves privileges; `drop view … ; create view …` does not. A `security_invoker` view read as `authenticated` then fails with `permission denied for view <name>` (Postgres `42501`), which the route's `mapSupabaseError` maps to a **500** — the whole read path 500s on every device. This is what happened when `0014` dropped/recreated `v_code_stories` to retype `priority` but never re-added `grant select … to anon, authenticated, service_role` (fixed in `0017`). The `migration-lint` `view-grant` rule now fails the build on a bare `create view` without a matching re-grant — see the `migration-lint` skill.

- **A `select *` / `select t.*` view freezes its column list at CREATE time** — a column ADDed to the base table *later* never appears in the view until you **recreate** it (`create or replace view … select t.*` re-expands `*` and appends the new column, per the rule above). The trap compounds with `.overrideTypes<Row[]>()`: the override *claims* the column is present so typecheck stays green, but the view returns rows without it → the field is `undefined` (not `null`) at runtime, slipping past a `!== null` guard and into a crash. `task_items` froze at `0002` and silently dropped `recurrence` (`0006`) and `priority` (`0010`) — every task read back `priority: undefined`, white-screening the tasks views — until `0011` recreated it. **After adding an `items` column, recreate `task_items` in the same migration.**

- **Adding a parameter to an existing RPC CREATES A SECOND FUNCTION — drop the old signature first, then re-grant.** Postgres overloads on the argument list, so `create or replace function f(a, b, c default …)` leaves `f(a, b)` in place. PostgREST resolves an RPC by its *named* arguments, so the old call now matches **both** candidates and Postgres answers `function public.f(…) is not unique` — every call through that endpoint 500s. Write `drop function if exists f(<old arg types>);` before the create, and re-issue `grant execute on function f(<new arg types>)`: **grants do not carry across signatures**, so skipping that turns the ambiguity 500 into a `permission denied` 500 instead.

- **When a migration recreates a function, copy the CURRENT definition — not the one from the migration that introduced it.** Functions are re-`create or replace`d over their lifetime (`create_code_story` was rewritten by `0012`, `0014`, `0016`), so the earliest migration's body is stale: rebuilding from it silently reverts every later change, and because the function still compiles and returns rows, nothing fails at apply time. `0025` rebuilt `create_code_story` from `0004` and dropped `0014`'s `top_of_project_priority()` landing — new stories went back to appending at the Backlog bottom, caught only by the `database` integration suite (`check:slow`). **`grep -l '<function name>' database/migrations/*.sql` and take the body from the LAST hit**, or read it off the live DB with `pg_get_functiondef`.

- **A multi-statement `client.query('<whole .sql file>')` is already atomic — a *pair* of queries is not.** Postgres wraps a simple-query batch in an implicit transaction, so a file that fails on statement 9 leaves nothing from statements 1–8. That guarantee stops at the batch: a follow-up `insert` recording the apply is its own transaction, so a crash (or a rejected insert) between them leaves the schema changed and the record missing. Wrap both in an explicit `begin`/`commit` when they must agree — `applyMigration` in `database/src/deploy.ts` does.

- **A BEFORE trigger validating two columns' coherence breaks the referential cascades that touch them — defer the check to commit.** When a trigger enforces a cross-column rule (e.g. `items.intended_epic_id` must belong to `items.intended_project_id`), a parent delete whose `on delete set null` / `cascade` actions null those columns **one statement at a time, in arbitrary order** trips the trigger on the transient half-updated row — so deleting the parent fails even though its end state is coherent. Use a **`create constraint trigger … after insert or update … deferrable initially deferred`** and **re-read the row by `new.id` in the body** (each queued event carries its own stale `NEW`; only the settled row matters). PostgREST runs each request in its own transaction, so a genuinely incoherent user write still errors on that request. Only the real-Postgres integration suite catches this — the JS mock has no cascades.

- **A trigger that watches a column for "a human changed this" also fires on a referential cascade — watch the direction, not just the change.** `on delete set null` writes the column with no human stating anything, so `new.folder_id is distinct from old.folder_id` is true when a folder is deleted, and a claim/audit/lock trigger keyed on that silently claims every orphaned row. Guard the FK columns on the **non-null direction** (`… is distinct from … and new.col is not null`): a cascade only ever writes NULL, so excluding that direction separates it from a real edit precisely, at the cost of the vanishing case where a human hand-clears a label. Same root cause as the deferred-constraint entry above, different shape — this one modifies `NEW`, so it must stay a `before update` trigger. Only the real-Postgres integration suite catches it; the JS mock has no cascades.

- **Two `before` triggers on the same table fire in ALPHABETICAL order of trigger name, so the name is load-bearing.** `items_claim_from_classifier` sorting before `items_inherit_folder_on_dispatch` is the only reason a subtask that inherits its root's folder at dispatch isn't *claimed* by that write — the claim trigger has already run and seen `folder_id` still null. A rename that inverted the order would change behaviour with nothing failing to apply, so assert the ordering in the integration suite rather than trusting the names to stay put.

- **A subtask must be inserted with `item_type = 'task'`.** `items_task_only_fields` permits a non-task type only on a row with `parent_id is null` (or on a `code` row), so a child seeded with the column default `unclassified` is rejected by the CHECK — a fixture failure that looks nothing like the shape it was meant to exercise.

- **A row inserted with a column an insert trigger derives from arrives in the trigger's END state, not the state you meant to test.** alfred's `inherit_dispatched_at` stamps `dispatched_at` at insert whenever a `folder_id` is present, so a fixture that inserts a *filed* row to then "dispatch" it never makes the null → non-null transition an `after update … when (old.x is null and new.x is not null)` trigger keys on — the diff silently logs nothing and the assertion fails for a reason that looks nothing like the cause. Seed the row **without** the derived column and apply it in the same UPDATE that performs the transition.

- **Date `comm_messages` seeds in `database/src/assertions.ts` relative to now.** The assertions
  share one database and the later sweep one counts every row older than 60 days, so a literal
  `received_at` passes until it ages out, then fails that unrelated assertion (`the sweep deleted
  N rows, expected 1`).

- **`items.due_date` is a `timestamptz`, so it reads back as a full ISO timestamp — never compare it to a `YYYY-MM-DD` string.** The write schema accepts a date-only string and Postgres coerces it to midnight, so what you send (`2026-09-04`) is not what you get back (`2026-09-04T00:00:00+00:00`): `iso === row.due_date` is **always false**, and string day-math (`addDays`) throws `RangeError: Invalid time value` on it. Normalise with `.slice(0, 10)` before comparing or adding. Nothing catches this for you — every due-date fixture in the repo is date-only, so a test written from one passes while the shipped feature never matches.

- **A `timestamptz` read back from PostgREST (`2026-09-09T14:50:00.123456+00:00`) and a JS `toISOString()` (`…00.123Z`) don't compare as strings.** The offset spelling and precision differ, so `>=` on the text can be wrong (`…00.123456+00:00` sorts before `…00.123Z` though it is later) — `Date.parse` both. To make a write conditional on a value you read (a compare-and-set on a request stamp), send it back **verbatim** as `col=eq.<value>`; `URLSearchParams` escapes the `+`, so decode the URL before asserting on it.

- **In plpgsql, `record IS NOT NULL` is NOT the negation of `record IS NULL`.** For a composite value, `IS NULL` means *every* field is null and `IS NOT NULL` means *every* field is non-null — so a row that was found but has any nullable column empty satisfies **neither**. `select … into v_row …; if v_row is not null then` therefore silently skips a row that exists, with no error. Use **`found`** (plpgsql sets it after every `SELECT … INTO`) to test whether a row came back, or `select <the one column> into <scalar>` when that's all you need. The `if v_row is null then raise …` idiom is fine — that direction does mean "no row".

- **A single `UPDATE` is NOT immune to a unique violation when it swaps two rows' values.** A plain `unique` index / `UNIQUE` constraint is **non-deferrable**: Postgres checks it **per row, mid-statement**, not at statement end. So `update t set priority = case ref when p_a then b_pri when p_b then a_pri else priority end where ref in (p_a,p_b)` over a `unique(priority)` index **409s** — `duplicate key value violates unique constraint` — the moment it rewrites the first row to a value the second still holds (ALF-35's reorder bug, fixed in `0007`). The fix is a **deferrable** constraint — a table CONSTRAINT, not a plain index (a bare `create unique index` can't be deferrable). Even `initially immediate` is enough: a deferrable constraint is checked at the **end of each statement**, so the one CASE update stands while ordinary writes still fail fast on a real duplicate. (Parking a row on a sentinel instead works under a plain index, but not on a Realtime-published table — see the swap table-row above.) The "one statement is atomic so it can't transiently duplicate" intuition is wrong for non-deferrable constraints.

- **Fractional ranking exhausts `double precision` — a midpoint rank needs a respace, or it eventually collides forever.** Inserting at `(above + below) / 2.0` halves the gap it lands in, so ~50 insertions into the *same* gap leave the two bounds as adjacent doubles, the midpoint rounds onto one of them, and `unique(priority)` answers 23505 → PostgREST **409**. It is permanent, not flaky: the failed transaction rolls back, so the next attempt recomputes the same collision (alfred's `code_items.priority` reached this in production — every code dispatch 409'd while task dispatch, which never touches the column, was fine). Guard every midpoint site (`top_of_project_priority`, `move_code_priority_in_project`; the `min - 1` / `max + 1` jump branches can't collide): `exit when v_new <> v_above and v_new <> v_best`, else `perform respace_code_priorities()` and take a second pass against consecutive-integer neighbours. The respace rewrites every rank in one statement, so the unique index must be a `deferrable` **constraint** (per the entry above) and the function must `set constraints … deferred`. Two traps in the respace itself: `setval` to re-park the sequence needs **UPDATE** on it, not just the `usage` grant (`0008`); and it must be **one** statement under the deferred constraint — a two-pass "park in a disjoint band, then land" rewrite broadcasts every parked rank over Realtime (and subtracting the row number from the parking offset, `-1000000 - rn`, silently **reverses** the whole order).

- **A live Supabase project is diagnosable over HTTPS when port 5432 isn't reachable.** Sandboxed/remote sessions (Claude Code for web) commonly block direct Postgres egress — `psql` and `pg` just `ETIMEDOUT`. With `SUPABASE_ACCESS_TOKEN` set (added per session; see *query Postgres via the Management API* below), the Management API reaches the same database: `POST https://api.supabase.com/v1/projects/<ref>/database/query` with `{"query": "…", "read_only": true}` runs SQL, and `GET /v1/projects/<ref>/analytics/endpoints/logs.all?sql=…&iso_timestamp_start=…&iso_timestamp_end=…` reads the project's own logs. The **logs are what name a production failure**: `edge_logs` (join `metadata` → `request`/`response` via `cross join unnest`) gives the failing path and status code, and `postgres_logs.event_message` gives the Postgres error behind it. Default the window explicitly — an unbounded log query returns `[]`. The project ref is the `<ref>` subdomain of the public Supabase URL.

### Security traps

These are Supabase-specific footguns that silently create vulnerabilities. alfred is single-user, so several are low-stakes here — but they apply the moment the schema grows a second user or a new table/view/function.

- **Never use `user_metadata` / `raw_user_meta_data` in authorization decisions.** It is **user-editable** and can appear in `auth.jwt()`, so anyone can rewrite it. Put authorization data in `app_metadata` / `raw_app_meta_data` (server-controlled) instead — never in an RLS policy keyed off `user_metadata`.

- **`SECURITY DEFINER` bypasses RLS — never reach for it to silence a permission error.** A definer function runs as its creator (usually a `bypassrls` role like `postgres`), so it silently removes access control instead of fixing the cause (the cause is almost always a missing GRANT — see the Data-API section above). alfred's `get_subtree` / `complete_subtree` are deliberately `SECURITY INVOKER` so the caller's RLS still applies — keep them that way. Also note Postgres grants `EXECUTE` to `PUBLIC` by default, so any `SECURITY DEFINER` function in `public` is callable by `anon`/`authenticated` with no extra grant — keep such functions out of exposed schemas and add an `auth.uid()` check in the body.

- **Views bypass RLS by default.** A plain view runs with the *view owner's* privileges, leaking rows past the underlying table's RLS. On Postgres 15+ create them `WITH (security_invoker = true)`; on older versions revoke `anon`/`authenticated` access or put the view in an unexposed schema. (alfred's Software-Factory views — `task_items`, `v_code_stories` — must stay `security_invoker`.)

- **`auth.role()` is deprecated — target the role with the policy's `TO` clause instead.** Beyond deprecation, `auth.role() = 'authenticated'` passes for anonymous sign-in users (they carry the `authenticated` Postgres role), so it silently fails open if anonymous auth is ever enabled.

- **Deleting an auth user does not invalidate their existing access tokens.** Revoke sessions / sign out first; rely on short JWT expiry. (Single-user alfred rarely deletes its one user, but worth knowing before any account-management feature.)

---

## Version Gotchas

### supabase-js v1 → v2 (still common in training data)

- **v1:** `.insert()`, `.update()`, `.upsert()` returned the affected rows automatically.
  **v2:** These return `{ data: null }` by default. Chain `.select()` to get rows back.

- **v1:** `.single()` returned a 406 error if no row found.
  **v2:** `.single()` returns a PostgrestError with code `PGRST116` for zero rows. Use `.maybeSingle()` for optional lookups.

- **v1 type generation used `@supabase/supabase-js`'s built-in types.**
  **v2:** Use `npx supabase gen types` from the CLI and pass `Database` generic to `createClient<Database>()`.

### @supabase/auth-helpers → @supabase/ssr (deprecated April 2024)

| Old (deprecated) | New (@supabase/ssr) |
|---|---|
| `createClientComponentClient()` | `createBrowserClient(url, key)` |
| `createServerComponentClient({ cookies })` | `createServerClient(url, key, { cookies: { getAll, setAll } })` |
| `createRouteHandlerClient({ cookies })` | `createServerClient(url, key, { cookies: { getAll, setAll } })` |
| `createMiddlewareClient({ req, res })` | `createServerClient(url, key, { cookies: { getAll, setAll } })` in middleware |

The `@supabase/ssr` cookie API changed from the single-method `get/set/remove` style to the batch `getAll/setAll` style. Code examples from before mid-2024 will use the old single-method form and will produce TypeScript errors against current `@supabase/ssr`.

---

## What Was Deliberately Left Out

- **Realtime beyond a Worker's own writes.** Only `code_items`, `epics` and `items` are subscribed (see the realtime row in the Plain-English table above — a Worker is the second, non-browser writer of each). Folders and `projects` stay seed-once, and live cross-device INSERT/DELETE sync is not built.

- **Supabase Storage** (file uploads, buckets): not used in alfred's schema. Don't reach for `supabase.storage` unless a future feature explicitly requires it.

- **Edge Functions** (`supabase.functions.invoke()`): alfred's server logic lives in Next.js Route Handlers and Server Actions. Edge Functions are excluded to keep the stack simple.

- **`supabase.auth.admin.*` methods** (create/delete users, list all users): these require the service_role key and only belong in admin tooling, not application code.

- **Supabase Vault and Secrets**: not relevant to this project's schema.

- **Row-level security with multiple users / team patterns**: alfred is single-user. The RLS section covers the single-owner policy pattern only (all rows belong to the one authenticated user). Multi-tenant patterns (team_id, org_id, shared ownership) are omitted intentionally.

- **`ltree` / `materialized path` for subtask trees**: alfred uses the adjacency list (`parent_id` self-reference) which is simpler to write and maintains. Recursive CTEs handle arbitrary-depth reads. Nested sets and ltree are more complex and not needed here.

---

## Quick Reference: Project Env Vars

| Variable | Scope | Used for |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Public (browser-safe) | PostgREST and Auth endpoint |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (browser-safe) | Authenticated by RLS policies |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only — never `NEXT_PUBLIC_` | Bypass RLS in trusted server scripts only |

### New API key format (`sb_publishable_…` / `sb_secret_…`)

As of the alfred project's Supabase project (provisioned June 2026), Supabase issues
**new-format API keys** that replace the legacy JWT anon/service_role keys:

- **Publishable key** `sb_publishable_…` → use as `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  (the browser-safe client key; replaces the legacy `anon` JWT). Works with
  `createBrowserClient` / `createServerClient` exactly where the anon key did.
- **Secret key** `sb_secret_…` → use as `SUPABASE_SERVICE_ROLE_KEY` (server-only;
  replaces the legacy `service_role` JWT). Bypasses RLS — never `NEXT_PUBLIC_`.
- The **legacy `service_role` JWT** (`eyJ…`) still works and is occasionally needed by
  older tooling; alfred keeps it in `SUPABASE_SERVICE_ROLE_JWT` (server-only) as a fallback.

Keep the env-var *names* canonical (`NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`) so app code stays generic; only the *values* are the new format.

### Operating note: Supabase moves fast — verify, don't trust training data

Function signatures, `config.toml` keys, and CLI subcommands change between Supabase
versions. Before implementing an unfamiliar feature, skim `https://supabase.com/changelog.md`
for relevant `breaking-change` tags and fetch the specific docs page (append `.md` to any
docs URL for the markdown version). Discover CLI commands with `--help` rather than guessing,
and always **verify a change with a follow-up query** — a fix without verification is incomplete.

### Merging a migration applies it

`.github/workflows/migrate.yml` runs the applier (`database/src/deploy.ts`) on every push to
`main`. Pending is decided from the database's own
`public.schema_migrations` ledger, so re-runs are no-ops. **Shipping a migration is merging it —
there is no sanctioned way to hand-apply one to a live instance any more**, not even to iterate
before the PR lands; validate a new migration against real Postgres with
`npm run check:slow -w database` (the throwaway-cluster integration suite) instead. Mechanics live
in [`database/README.md`](../../../database/README.md#applying-on-merge-the-default-path); don't
restate them in a migration's rollout notes.

A database with schema but no ledger is **refused**, not guessed at, and adopting one is an
explicit `--baseline <verified migration>`. Assume nothing about how far along a database is: live
databases have been found nine migrations behind, and missing `0016`'s function rewrite.

**To find out where a database really stands, replay every migration into a throwaway cluster
(`startCluster` + `applyMigrations`, as `src/run.ts` does) and diff the live one against it.** Diff
*objects* (tables/columns/constraints/indexes) **and** `md5(p.prosrc)` per function — a migration
that only rewrites a function body is invisible to an object-level diff, which is exactly how
a live database read as complete while missing `0016`. Compare `prosrc`, not `pg_get_functiondef`: the
latter regenerates its header and differs across server versions (local 16 vs Supabase 17).

Nothing orders that apply against Vercel's deploy of the same commit, so the code can go live a
beat before its schema. Write migrations **expand-then-contract**: the new schema must work with
the code already running, and a column/table is dropped only in a later migration.

### In the Claude Code web/remote sandbox, query Postgres via the Management API

The remote sandbox allows outbound **HTTPS only** (through the agent proxy); raw Postgres TCP
to the pooler (5432 **and** 6543) is blocked, so `psql` and `pg.Client` both hang and fail with
a bare `timeout expired`. There is no sanctioned way to hand-apply a migration any more (see
above — CI applies on merge), but ad-hoc read SQL — e.g. verifying what a merge just applied —
still has nowhere else to go from the sandbox. It runs over the **Management API** with a
`SUPABASE_ACCESS_TOKEN` (a PAT). The cloud environment deliberately **doesn't** inject one: the
PAT can run any SQL and reset the database password. When a task needs prod diagnostics, ask
the user to add it to that session's environment. `env | grep -c SUPABASE_ACCESS_TOKEN` shows
whether it's there; `frontend/.env.local` is absent from a sandbox clone, so don't look there.

```bash
curl -sS -X POST "https://api.supabase.com/v1/projects/<ref>/database/query" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H "Content-Type: application/json" \
  --data @body.json   # body.json = {"query":"<the migration SQL>"}
```

A multi-statement migration body applies in one call; success returns the last statement's
rows (`[]` for DDL), HTTP 201. Build `body.json` with `JSON.stringify` from the `.sql` file
rather than escaping by hand. The **project ref** is the `<ref>` subdomain of the public
Supabase URL (`https://<ref>.supabase.co`). This same endpoint is the way to verify a change afterwards (query
`information_schema` / `pg_constraint`), since no Postgres client can reach the DB directly.

### A new CHECK constraint breaks the DEPLOYED frontend until the PR ships

Adding a column is safe to apply ahead of a deploy — the running app ignores it. **Adding a
`CHECK` over that column is not**: the deployed frontend writes without knowing the new
invariant, so a PATCH that was legal a minute ago starts failing. `items_dispatched_needs_folder`
did exactly this — the old `moveToInbox` sent `{ folder_id: null }` alone, leaving a backfilled
`dispatched_at` on a folderless task, and every "Move to → Inbox" 500'd until the matching
frontend deployed.

So before applying a constraint-adding migration, **grep the deployed write paths for one that
sends only half the new invariant** and decide the order deliberately: deploy first, or apply and
merge in the same sitting. Say which in the PR body, with the `alter table … drop constraint …`
escape hatch, so whoever picks it up knows the schema is ahead of the app.

### Regenerating `database.types.ts`

`npm run gen-types -w database` rebuilds `frontend/lib/database.types.ts` from
`database/migrations/`: it applies them to a throwaway cluster and renders the result with
postgres-meta's TypeScript template — the engine inside the CLI's typegen container, pinned in the
lockfile. No live database, no access token, no Docker. `-- --check` reports a stale committed file
(exit 1) without writing. Regenerate on the branch that adds the migration; never hand-edit the file.

**`check:slow` enforces it**, so forgetting is a red push rather than a frontend typed against a
schema that no longer exists. The assertion runs only on a branch that touches
`database/migrations/` — nothing else can make the committed types stale.

Two consequences of describing a local cluster rather than a hosted project, both intended:

- Supabase's managed schemas (`graphql_public`, `auth`, `storage`) are **absent** — app code only
  ever reaches through `Database['public']`.
- `__InternalSupabase.PostgrestVersion` can't be observed locally, so it's a constant in
  `database/src/gen-types.ts`; bump it by hand when Supabase upgrades PostgREST.

**The formatting comes from the workspace-hoisted Prettier**, which postgres-meta calls internally —
so a Prettier major bump reflows the whole file (3.9.x adds `X extends (Y extends …)` parens 3.8.x
strips). That churn is the generator's to produce: re-run it, never hand-fix the file.

Don't reach for `supabase gen types --db-url`: the current CLI (2.106.0) demands an access token for
it, and introspecting a hosted project drags in whatever tables that database carries beyond the
migrations, burying the real diff.

**Direct connection is IPv6-only — use the session pooler from IPv4 networks.** The
`DATABASE_URL` from the dashboard's *Direct connection* tab points at
`db.<ref>.supabase.co`, which publishes **only an AAAA (IPv6) record**. On an IPv4-only
machine (most home/CI networks) `psql` fails with `could not translate host name … to
address`. Fix: use the **Session pooler** URI, which is IPv4-proxied for free:

```
postgresql://postgres.<project-ref>:<password>@aws-1-<region>.pooler.supabase.com:5432/postgres
```

The pooler user is `postgres.<project-ref>` (not bare `postgres`), and the host is
`aws-0-` **or** `aws-1-<region>` — try both; the wrong tenant prefix errors with
`Tenant or user not found`. If you don't know the region, map the project's IPv6 (from
`nslookup -type=AAAA db.<ref>.supabase.co`) against AWS's published `ip-ranges.json`, or
just read it off the dashboard's Session-pooler string. alfred stores the pooler URI in
`frontend/.env.local` as `DATABASE_URL` (gitignored). Query it with
`npm run psql -w database -- <psql args>`, which resolves that URL and passes the password as
`PGPASSWORD` — never paste the URI into a command.

### Raw `psql -f migration.sql` does NOT get Supabase's auto-grants

When you apply a migration through `supabase db push` or the dashboard SQL editor,
Supabase auto-grants table privileges to `anon` / `authenticated` / `service_role`. When
you apply the **same SQL with raw `psql` as the pooler `postgres` user**, those roles get
only `REFERENCES, TRIGGER, TRUNCATE` — **not** `SELECT/INSERT/UPDATE/DELETE`. Symptom: the
app and the service-role ingress both 500 with **`permission denied for table items`**
even though RLS policies look correct (RLS gates *which rows*; table GRANTs gate *whether
the role may touch the table at all* — you need both). Every migration applied via `psql`
must therefore include explicit grants, e.g.:

```sql
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on items, folders to anon, authenticated, service_role;
grant execute on function get_subtree(uuid), complete_subtree(uuid) to anon, authenticated, service_role;
```

`anon` stays locked out by RLS (no policy), `authenticated` is gated by its policy, and
`service_role` bypasses RLS — so granting DML to all three is safe. GRANTs are idempotent,
so it's fine to re-run them on an already-provisioned DB.

Supabase frames this as **Data API exposure**: a table created by raw SQL is only reachable
through PostgREST once the API roles have been GRANTed access, and the project's *Data API
settings* (dashboard → Integrations → Data API) decide whether new tables are auto-exposed.
This is **separate from RLS** — GRANTs decide whether a role may touch the table at all; RLS
decides which rows it sees once it can. Always pair public grants with RLS enabled. See
[Exposing a Table to the Data API](https://supabase.com/docs/guides/api/securing-your-api.md).

**Guardrails for this class (the JS mock can't catch it).** Two checks gate the grant / RLS /
constraint bugs that only manifest in real Postgres: `migration-lint` (`check:fast`) statically
fails the build if a `create sequence` lacks a USAGE grant to the API roles (the `0005`→`0008`
500); and the **`database` integration suite** (`check:slow` — `npm run check:slow -w database`,
`src/run.ts`) spins up a throwaway Postgres, seeds the Supabase-provided objects (the three API
roles + the `supabase_realtime` publication 0003 needs), applies **every** migration in order,
and asserts each RPC as the real `authenticated` / `anon` roles via `SET ROLE` — so a missing
grant, an RLS gap, or a non-deferrable-unique 409 (the `0007` swap bug) is a red gate, not a
shipped 500. Add a regression there for any new DB-semantics bug. See the `migration-lint` and
`backpressure` skills. When an assertion reads a `timestamptz` as text to check a date, render it
in UTC (`(col at time zone 'utc')::text`): `::text` alone uses the session zone, so a check that
passes on CI (UTC) fails on a laptop in another zone with no other symptom.

### `supabase db dump` and restoring the dump

`supabase db dump` writes **schema only** by default (no data, no roles); add `--data-only --use-copy`
for the data. A full logical dump is the schema dump followed by the data dump. Two gotchas bite when
you restore that dump into a **vanilla** Postgres (e.g. a CI throwaway) rather than another Supabase
project:

- **The schema dump references the hosted `extensions` schema** (Supabase keeps its extensions
  there), so a bare cluster fails the restore with `ERROR: schema "extensions" does not exist`. A real
  Supabase target already has it. To verify a dump on vanilla Postgres, rebuild the schema from the
  committed migrations instead and load only the **data** — data-only SQL has no such reference.
- **`items.parent_id` is a self-referential (circular) FK.** A plain data-only load fails on row
  ordering (`pg_dump` even warns at dump time). Load the data with `set session_replication_role =
  replica;` first (superuser only) to disable FK/trigger checks during the COPY — the source data is
  already consistent. The uploaded backup artifact bakes this guard in around its data section so the
  restore works anywhere. `database/src/backup.ts` is the worked example.
- **`--data-only` dumps every non-excluded schema, not just `public`.** It includes Supabase's managed
  `auth`/`storage` data (e.g. `COPY "auth"."audit_log_entries"`), which fails to restore into a cluster
  that only has your `public` schema (`ERROR: schema "auth" does not exist`). Scope both dumps with
  `--schema public` so the artifact is just the app's own data.
- **Rebuilding the verify schema from the repo couples the restore to repo↔production parity.**
  When the dump's `COPY` carries a column the checked-out migrations can't build, the load aborts
  on a perfectly sound dump (`ERROR: column "…" of relation "items" does not exist`) and the day's
  backup is lost to a stale verifier. `migrate.yml` applies on merge, so production is normally at
  or behind `main` — but a scheduled run pins its commit (a re-run replays it while production
  moves on), `db-backup-*` and `db-migrate-*` are separate concurrency groups so a merge can land
  mid-dump, and a reverted migration or hand-applied DDL puts production ahead outright. Read the
  dump's own `COPY` headers, diff them against the schema you just built, and treat *production
  ahead of repo* as its own outcome: name it, add the drifted columns/tables as `text` so the
  payload still loads and counts, upload, then exit non-zero. Only that direction matters — a dump
  *short* of the repo defaults the rest and must stay green. `database/src/backup.ts` is the
  worked example.
- **A verify schema built from the migrations alone is one table short.**
  `public.schema_migrations` is created by `database/src/deploy.ts`, never by a migration (it has to
  exist before the first migration can be judged pending), yet it lives in `public` and so rides in
  every `--schema public` dump. Build the verify schema from the migrations **plus** `ensureLedger` —
  whatever the deployer leaves in `public` is part of production's schema. Miss it and the drift
  check above reports *production ahead of repo* on **every** run, on a gap no migration may ever
  close: the backup uploads and the job still exits 1. `buildVerifySchema` is the worked example.
- **A migration that SEEDS a row collides with the dump's own copy of it.** The verify schema is
  built from the migrations, so `0035_reader`'s singleton (`insert into reader_health (id) values
  (1)`) is already sitting there when the data loads — the COPY hits `duplicate key value violates
  unique constraint "reader_health_pkey"`, and under `--single-transaction` that one collision
  aborts the whole load of a perfectly sound dump. Build the schema, then `truncate` every public
  base table: the verify database is a TARGET for production's data, and rows the migrations
  planted on the way are residue in its path. `buildVerifySchema` is the worked example.
- **Match the restore server's major version to Supabase's.** Supabase runs **Postgres 17**, whose
  `pg_dump` writes PG17-only GUCs into the dump preamble (e.g. `SET transaction_timeout = 0;`). Loading
  that into an older server fails with `unrecognized configuration parameter "transaction_timeout"` and
  (under `ON_ERROR_STOP`) aborts the whole restore — so a throwaway verify cluster must be `postgres:17`,
  not `:16`.

> See `references/` for detailed SQL patterns: `references/rls-policies.md` for policy templates, `references/recursive-subtasks.md` for the WITH RECURSIVE CTE.
