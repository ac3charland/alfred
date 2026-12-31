---
name: migration-lint
description: >
  Covers migration-lint, the linter over database/migrations, and migration numbering: the
  database/migrations/LATEST file that stops two branches both taking a number. Use when adding a
  migration or picking its number, resolving a merge conflict in LATEST, fixing a sequence-grant,
  view-grant, unique-number, no-gaps or latest-migration finding, adding or changing a rule, or
  wiring it into the build. Trigger on: "migration-lint", "lint the migrations", "add a migration",
  "LATEST", "duplicate migration number", "migration number conflict", "skipped number",
  "permission denied for sequence", "permission denied for view", "missing grant", or editing
  tools/migration-lint.
---

# migration-lint — lint the SQL migrations

## What it is and why

`tools/migration-lint` is a small, self-contained TypeScript CLI that statically checks
`database/migrations/*.sql`. Migrations are applied with raw `psql` (not `supabase db push`),
which doesn't auto-grant new objects to the API roles — so a `create sequence` whose USAGE
grant is forgotten is a latent 500 (`permission denied for sequence`, shipped once as the
0005→0008 bug). This linter catches that class at commit time, cheaply, with no database.

It runs in the repo's **`check:fast`** gate (pre-commit), wired into the **root** `check:fast`
ahead of the workspace fan-out (mirroring `skill-lint`) — static and fast, relevant on every
commit. The numbering rules also run by themselves in their own CI workflow (below). The deeper,
real-Postgres counterpart is the `database` integration suite (`check:slow`); see the `supabase`
and `backpressure` skills.

## Running it

Always through the package script, never the binary:

```bash
npm run lint:migrations -w tools/migration-lint            # lint database/migrations
npm run lint:migrations -w tools/migration-lint -- <dir>   # lint a different dir (fixtures/tests)
npm run lint:migrations -w tools/migration-lint -- --rule unique-number   # only the named rule(s)
```

## The rules

| Rule | Fires when | Fix |
| --- | --- | --- |
| `sequence-grant` | a `create sequence X` has no `grant usage` (or `all`) on `X` to all of `anon`, `authenticated`, `service_role` anywhere in the migrations | add `grant usage on sequence X to anon, authenticated, service_role;` |
| `view-grant` | a bare `create view X` (NOT `create or replace`) has no `grant select` (or `all`) on `X` to all three roles **at or after** that create | add `grant select on X to anon, authenticated, service_role;` in the same migration |
| `unique-number` | two migrations share a `NNNN` number (compared as integers: `42_x.sql` clashes with `0042_y.sql`), or a `.sql` name has no numeric prefix | renumber **every migration your branch added**, in order, to follow `main`'s highest, then update `LATEST`; rename a misnamed file to `NNNN_name.sql` |
| `no-gaps` | a number between 1 and the highest has no file | renumber so your migrations continue from `main`'s highest |
| `latest-migration` | `LATEST` is missing, or isn't exactly the highest-numbered filename plus one newline (silent while `unique-number` reports a clash) | write that line, as the finding gives it |

**`sequence-grant` aggregates grants across all files** (order-insensitive) — a grant in a
**later** migration satisfies an earlier `create sequence` (that's how `0008` clears `0005`).
Why all three roles: the insert RPCs are `security invoker`, so a column default's `nextval('X')`
runs as the *calling* role and needs USAGE.

**`view-grant` is order-aware**, because `drop view` (and the bare `create view` that follows)
*drops* the view's privileges — a grant from **before** the recreate no longer applies, so only a
re-grant at or after the last bare create counts. `create or replace view` preserves grants and is
ignored. This is the view analogue of the sequence 500: a `security_invoker` view with no SELECT
grant fails every read with `permission denied for view X` → a 500 (the `0014`→`0017` `v_code_stories`
bug; see the `supabase` skill).

## Migration numbers and `LATEST`

Two branches cut from the same `main` each take the next number, and each passes its own checks. The
applier's ledger is keyed by **filename**, so nothing would crash, but the pair's order would be
nobody's choice: a fresh database (and the integration suite) applies them by filename, production
by whichever merged first.

**`database/migrations/LATEST` stops both merging.** It holds the newest migration's full filename
and one newline. Every new migration raises the highest number (`unique-number` and `no-gaps` see to
that), so it has to change that one line, and the second PR to merge conflicts on it. GitHub refuses
a conflicting PR however old its checks are, so `main` needs no "up to date" requirement. A branch
that adds no migration is unaffected. Never give the file a merge driver: `merge=union` in
`.gitattributes` would keep both lines.

- **Pick the number from a fresh trunk**, never from your branch's directory:
  `git fetch origin main && git ls-tree --name-only origin/main database/migrations/`. Write your
  filename to `LATEST` (the last one, if you add several).
- **A conflict in `LATEST`** means another migration merged first, even if your numbers differ.
  Rebase onto `main`, renumber **every migration your branch added** (keeping their order) to follow
  `main`'s highest, write your new last filename to `LATEST`, push. Renaming only a colliding file
  can move it past a later migration of yours that depends on it.
- **Never rename an applied migration** — everything on `main` is (`migrate.yml` runs on every
  push). Under a new filename the ledger sees it as pending and runs it again.
- **A clash already on `main`** (every PR's `check-fast` is now red): rename the newer file if
  `migrate.yml` has not applied it yet; once both are applied, add the files to
  `LEGACY_SHARED_NUMBERS` in its own PR, by exact filename. Either way `LATEST` must end up naming
  the highest.
- **Four legacy clashes are grandfathered** (`0031`, `0041`, `0042`, `0060`) that way, so another
  file at any of those numbers still fails. A unit test keeps their files on disk.
- **A `.sql` file with no numeric prefix fails too:** the applier still runs it, sorted by name, but
  it can never be checked for a clash.
- **Where the rules run.** `check:fast` runs them all; `.github/workflows/migration-numbers.yml`
  (job `unique-numbers`, a required check) runs the three numbering rules with no install, in
  seconds. A required check must never be `paths:`-filtered: a skipped one never reports and blocks
  the merge.
- **What gets past it:** an admin merging over a red check that skipped `LATEST`, or two PRs that
  each replace the same old migration under its number (never renaming one already rules that out).

## Everyday gotchas

- **Comments / strings / function bodies can't false-match.** `stripNonCode` removes
  dollar-quoted blocks, block + line comments, and single-quoted literals before the regexes
  run, so a `create sequence` / `create view` mentioned in prose never counts. It is a **single
  left-to-right pass**, not independent `replaceAll`s: comments and string literals are mutually
  exclusive contexts, so stripping strings *before* comments let an apostrophe in a `--` prose
  comment (e.g. "the story's project") open a phantom string that swallowed the real SQL after it —
  silently blinding every rule to statements in between (it hid `0014`'s `create view`). Keep the
  scan single-pass.
- **Quoted, schema-qualified names normalize.** `public."Foo_Seq"`, `"foo_seq"`, and `foo_seq`
  all match the same sequence (`normalizeName` strips quotes/schema and lowercases).
- **Each grant is scoped to its own statement** (`[^;]+?`), so a prior `grant … on table …;`
  can't bleed into a sequence grant's match.

## Maintaining the tool

Standard rule-registry split mirroring `tools/demo-lint`: `src/migrations.ts` gathers the pure
`MigrationsContext` (the migration filenames; `LATEST`'s content; created sequences + USAGE grants; created views +
order-aware SELECT grants, where a bare `create view` resets that view's grant set — parsed via
`stripNonCode` / `parseSql`), `src/rules.ts` holds the rule registry (add a `Rule` to the exported
`rules` array to lint something new), `src/lint.ts` runs them, `src/cli.ts` is the entry point
(`--rule <name>` runs only the named rules). Same source
constraints as the rest of `tools/*` — explicit `.ts` import extensions, erasable syntax only,
no `process.exit()`, no `.sort()` (use `toSorted()`); see the `showboat` skill's
maintainer notes. Tests run under ts-jest ESM via the package's `check:fast`.
