---
branch: claude/sleepy-johnson-ipkzbn
---

# Two migration PRs can't both merge, without requiring up-to-date branches

*2026-12-31T14:22:20.302Z*

Every new migration must write its filename into `database/migrations/LATEST`, so the second of two migration PRs conflicts in git. All runs use a throwaway repo holding a copy of the real migrations (`scratch-repo.sh`, which stops at `0065`); nothing here touches `main`.

Spec: [ALF-380](../../specs/archive/ALF-380.html)

## Coverage

| Criterion | Shown by |
| --- | --- |
| AC1 · a migration without a `LATEST` update fails `check:fast` and `unique-numbers`, with the line to write | [Forgetting LATEST](#forgetting-latest) |
| AC2 · adding the migration and updating `LATEST` passes | [Forgetting LATEST](#forgetting-latest) |
| AC3 · merging one of two green migration branches makes the other conflict, same number or not | [Two branches](#two-branches) |
| AC4 · a branch with no migration still merges cleanly | [Two branches](#two-branches) |
| AC5 · keeping your line without renumbering fails; renumbering and updating passes | [Resolving the conflict](#resolving-the-conflict) |
| AC6 · a skipped number fails; today's migrations pass every rule | [Skipped numbers and today's set](#skipped-numbers-and-todays-set) |
| AC7 · no workflow pushes to a PR's branch; conflicting PRs are still flagged | [No pushes, still flagged](#no-pushes-still-flagged) |
| AC8 · skills and README no longer describe the up-to-date rule or the updater as current | [Docs](#docs) |
| AC9 · `LATEST` deleted, empty or with an extra line fails | [Forgetting LATEST](#forgetting-latest) |
| AC10 · a PR adding two migrations names the second, and still conflicts | [Two branches](#two-branches) |
| AC11 · a taken number plus a stale `LATEST` reports only the renumbering | [Resolving the conflict](#resolving-the-conflict) |
| AC12 · the applier ignores `LATEST` | [The applier](#the-applier) |
| Added · `LATEST` has no git merge driver, which would keep both lines | Not shown: the claim is that nothing is configured; pinned by `merge.test.ts` |

## Forgetting LATEST

A migration is added and `LATEST` is left alone. The first run has no `--rule` flags, which is how `check:fast` calls the linter; the second is the `unique-numbers` job. Then `LATEST` is updated.

```bash
grep -o 'lint:migrations -w tools/migration-lint[^&]*' package.json
grep -o 'lint:migrations -w tools/migration-lint.*' .github/workflows/migration-numbers.yml
```

```output
lint:migrations -w tools/migration-lint 
lint:migrations -w tools/migration-lint -- --rule unique-number --rule no-gaps --rule latest-migration
```

```bash
. docs/demos/migration-number-collisions/scratch-repo.sh
add 0066_reading_goals.sql
echo '# check:fast';          lint
echo '# unique-numbers job';  lint $NUMBERING
latest 0066_reading_goals.sql
echo '# after writing the line'; lint
```

```output
# check:fast

database/migrations
  ✗ error [latest-migration] LATEST says "0065_repair_pasted_session_refs.sql", but the newest migration is 0066_reading_goals.sql. Fix: make 0066_reading_goals.sql the only line in database/migrations/LATEST, ending with a newline.

migration-lint: 1 error(s), 0 warning(s).
exit 1
# unique-numbers job

database/migrations
  ✗ error [latest-migration] LATEST says "0065_repair_pasted_session_refs.sql", but the newest migration is 0066_reading_goals.sql. Fix: make 0066_reading_goals.sql the only line in database/migrations/LATEST, ending with a newline.

migration-lint: 1 error(s), 0 warning(s).
exit 1
# after writing the line

migration-lint: 0 error(s), 0 warning(s).
exit 0
```

`LATEST` deleted, empty, with an extra line, or missing its newline:

```bash
. docs/demos/migration-number-collisions/scratch-repo.sh
add 0066_reading_goals.sql
try() { echo "# $1"; lint $NUMBERING | grep -E 'LATEST|^exit' | sed 's/^ *//'; }
rm "$MIGRATIONS/LATEST";                                                      try deleted
: >"$MIGRATIONS/LATEST";                                                      try empty
printf '0065_repair_pasted_session_refs.sql\n0066_reading_goals.sql\n' >"$MIGRATIONS/LATEST"; try 'extra line'
printf '0066_reading_goals.sql' >"$MIGRATIONS/LATEST";                         try 'no newline'
```

```output
# deleted
✗ error [latest-migration] LATEST is missing, but the newest migration is 0066_reading_goals.sql. Fix: make 0066_reading_goals.sql the only line in database/migrations/LATEST, ending with a newline.
exit 1
# empty
✗ error [latest-migration] LATEST says "", but the newest migration is 0066_reading_goals.sql. Fix: make 0066_reading_goals.sql the only line in database/migrations/LATEST, ending with a newline.
exit 1
# extra line
✗ error [latest-migration] LATEST says "0065_repair_pasted_session_refs.sql\n0066_reading_goals.sql", but the newest migration is 0066_reading_goals.sql. Fix: make 0066_reading_goals.sql the only line in database/migrations/LATEST, ending with a newline.
exit 1
# no newline
✗ error [latest-migration] LATEST says "0066_reading_goals.sql" with no trailing newline, but the newest migration is 0066_reading_goals.sql. Fix: make 0066_reading_goals.sql the only line in database/migrations/LATEST, ending with a newline.
exit 1
```

## Two branches

Both branches in each pair are cut from the same `main` and pass every rule on their own. `merge_box` asks git what GitHub's merge box asks: does the branch still merge into `main` as it is now?

```bash
. docs/demos/migration-number-collisions/scratch-repo.sh
branch digest-window 0066_digest_window.sql
branch reading-goals 0066_reading_goals.sql
g checkout -q -b docs-only main; echo notes >"$SCRATCH/NOTES.md"; g add -A; g commit -qm docs; g checkout -q main
merge_box reading-goals
merge digest-window
merge_box reading-goals
merge_box docs-only
```

```output
digest-window adds 0066_digest_window.sql, LATEST = 0066_digest_window.sql, lint: exit 0
reading-goals adds 0066_reading_goals.sql, LATEST = 0066_reading_goals.sql, lint: exit 0
reading-goals -> main: merges cleanly
merged digest-window into main
reading-goals -> main: CONFLICT in database/migrations/LATEST
docs-only -> main: merges cleanly
```

Different numbers: one branch adds two migrations. It names the second, and still conflicts with a branch that adds one, whichever lands first.

```bash
. docs/demos/migration-number-collisions/scratch-repo.sh
branch one-migration 0066_digest_window.sql
branch two-migrations 0066_reading_goals.sql 0067_reading_streaks.sql
merge one-migration;  merge_box two-migrations
g reset -q --hard HEAD^
merge two-migrations; merge_box one-migration
```

```output
one-migration adds 0066_digest_window.sql, LATEST = 0066_digest_window.sql, lint: exit 0
two-migrations adds 0066_reading_goals.sql 0067_reading_streaks.sql, LATEST = 0067_reading_streaks.sql, lint: exit 0
merged one-migration into main
two-migrations -> main: CONFLICT in database/migrations/LATEST
merged two-migrations into main
one-migration -> main: CONFLICT in database/migrations/LATEST
```

## Resolving the conflict

The second branch merges `main` and keeps its own line, leaving its number taken. Only the renumbering error appears, with no filename to write (it is about to change). Renumbering and updating `LATEST` clears it.

```bash
. docs/demos/migration-number-collisions/scratch-repo.sh
branch digest-window 0066_digest_window.sql
branch reading-goals 0066_reading_goals.sql
merge digest-window
g checkout -q reading-goals
g merge -q --no-edit main >/dev/null 2>&1 || cat "$MIGRATIONS/LATEST"
echo '# keep my line';  latest 0066_reading_goals.sql
lint $NUMBERING
echo '# renumber';  g mv database/migrations/0066_reading_goals.sql database/migrations/0067_reading_goals.sql
latest 0067_reading_goals.sql
lint $NUMBERING
g add -A; g commit -qm renumber; g checkout -q main
merge_box reading-goals
```

```output
digest-window adds 0066_digest_window.sql, LATEST = 0066_digest_window.sql, lint: exit 0
reading-goals adds 0066_reading_goals.sql, LATEST = 0066_reading_goals.sql, lint: exit 0
merged digest-window into main
<<<<<<< HEAD
0066_reading_goals.sql
=======
0066_digest_window.sql
>>>>>>> main
# keep my line

database/migrations
  ✗ error [unique-number] migration number 0066 is used by 2 files: 0066_digest_window.sql, 0066_reading_goals.sql. Usually two branches cut from the same main each took the next number. Their order is then nobody's choice: a fresh database (and the integration suite) applies them by filename, production by whichever merged first. Fix: renumber every migration your branch added, keeping their relative order, so they follow main's highest number (git fetch origin main && git show FETCH_HEAD:database/migrations/LATEST) — renaming only the colliding one can move it past a later migration of yours that depends on it. If your branch added neither file, the clash is already on main: see "A clash already on main" in the migration-lint skill. Never rename a migration that is applied (everything on main is): the ledger is keyed by filename, so the new name would run again. After renumbering, update LATEST to your last migration.

migration-lint: 1 error(s), 0 warning(s).
exit 1
# renumber

migration-lint: 0 error(s), 0 warning(s).
exit 0
reading-goals -> main: merges cleanly
```

## Skipped numbers and today's set

A skipped number would let two PRs fill the gap without raising the highest, so neither would have to touch `LATEST`.

```bash
. docs/demos/migration-number-collisions/scratch-repo.sh
add 0067_reading_goals.sql
latest 0067_reading_goals.sql
lint $NUMBERING
```

```output

database/migrations
  ✗ error [no-gaps] no migration is numbered 0066, though higher numbers exist. New migrations continue from the highest number without skipping any. Fix: renumber the migrations your branch added, keeping their order, so they follow main's highest number.

migration-lint: 1 error(s), 0 warning(s).
exit 1
```

The committed directory, legacy shared numbers included, against all five rules:

```bash
newest=$(ls database/migrations/*.sql | tail -1)
[ "$(cat database/migrations/LATEST)" = "${newest##*/}" ] && echo 'LATEST names the newest migration'
npm run --silent lint:migrations -w tools/migration-lint
```

```output
LATEST names the newest migration

migration-lint: 0 error(s), 0 warning(s).
```

## No pushes, still flagged

No workflow can write to a branch or push. Then the real `conflict-check` tool runs against a scratch origin and a local stand-in for GitHub's API (`flagging.mjs`), after a migration has landed under two open PRs.

```bash
grep -rnE 'git push|ssh-key|contents: write|BRANCH_UPDATE_KEY|auto_merge' .github/workflows tools/conflict-check/src || echo 'no match'
```

```output
no match
```

```bash
node docs/demos/migration-number-collisions/flagging.mjs
```

```output

POST check-runs  merge-conflict: failure: Conflicts with main
This pull request no longer merges into `main`. Update the branch from `main` and resolve:

- `database/migrations/LATEST`
#2: conflicts in database/migrations/LATEST
#3: merges cleanly
exit 0
```

## Docs

Every remaining mention of an up-to-date requirement or the updater in the skills and the database README:

```bash
grep -rniE 'up.to.date.{0,4}(branch|requirement)|requires? (an )?(a )?.{0,12}up.to.date|workflow (may )?(merge|update)s?|BRANCH_UPDATE|updates a branch' .claude/skills database/README.md
```

```output
.claude/skills/migration-lint/SKILL.md:72:a conflicting PR however old its checks are, so `main` needs no "up to date" requirement. A branch
```

## The applier

A fresh PostgreSQL cluster, the real migrations directory with `LATEST` in it, and the function the deploy on merge calls.

```bash
node docs/demos/migration-number-collisions/applier.mjs 2>&1 | grep -E '^(LATEST|every|one)'
```

```output
LATEST is in the directory: true
every *.sql file applied, and nothing else: true
one ledger row for each: true
```
