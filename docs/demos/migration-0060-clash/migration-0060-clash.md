---
branch: claude/grandfather-0060
---

# Unblock main: grandfather the three applied 0060 migrations

*2026-12-24T20:38:20.895Z*

Three PRs each took migration number 0060 and merged on the same day, so every commit and every PR's check-fast failed. All three are applied in production, so renaming one would run it again. The migration-lint skill's fix for this case is to grandfather the exact filenames.

## Coverage

| Criterion | Shown by |
| --- | --- |
| The migrations on main pass the lint again | [The real migrations](#the-real-migrations) |
| Another file taking 0060 still fails | [A fourth 0060](#a-fourth-0060) |

## The real migrations

```bash
npm run -s lint:migrations -w tools/migration-lint -- --rule unique-number
```

```output

migration-lint: 0 error(s), 0 warning(s).
```

## A fourth 0060

```bash
dir=$(mktemp -d); cp database/migrations/*.sql "$dir"; echo "select 1;" > "$dir/0060_one_more.sql"; npm run -s lint:migrations -w tools/migration-lint -- "$dir" --rule unique-number 2>&1 | grep -oE "migration number 0060 is used by [0-9]+ files|[0-9]+ error\(s\)"; rm -r "$dir"
```

```output
migration number 0060 is used by 4 files
1 error(s)
```
