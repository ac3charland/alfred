# The recording hook

Every alfred cloud session writes its own `code_sessions` row through a Claude Code hook
(`tools/session-ledger/src/hook/`). Its hooks block is `settings.hooks.json` beside it, tested
there; it runs only once that block is in `.claude/settings.json`.

## What it writes

- **SessionStart** (`startup` only): `base_sha` = HEAD before the session changes anything,
  `builder_sha` (null outside the shallow clone's history), repo. Kept in
  `$TMPDIR/alfred-session-ledger/<session_id>.json` for later turns.
- **Stop** (every main-thread turn): the whole picture so far — the first typed message verbatim
  (`prompt_source = recorded`, frozen after its first write), skills at `base_sha`, ref, tokens per
  model for main and subagents. Never a cost and never a PR field.
- `POST /api/code/sessions/record` → `record_code_session`, which owns the column split with the
  backfill (header of `0050_record_code_sessions.sql`) and prices the usage at
  `session_created_at`. Until a Stop lands usage, the backfill's tokens and cost stand. A row with an unpriced model keeps its tokens, `cost_usd` null and
  `price_unknown`; the Worker's daily `RETENTION_CRON` tick re-prices once the page lists it.

## Operating it

- **Gate:** runs only with a `cse_…` `CLAUDE_CODE_REMOTE_SESSION_ID` and a non-empty
  `ALFRED_BASE_URL`. Unset `ALFRED_BASE_URL` in the environment to turn it off.
- **Silent by design:** exits 0, prints nothing. A failure is one line in
  `$TMPDIR/alfred-session-ledger/hook.log` (time · event · session · HTTP status or error name).
  No retry: the next Stop is the retry.
- **Inspect without posting:** pipe a Stop payload into `cli.ts stop --dry-run`. A dry run skips
  only the `ALFRED_BASE_URL` half of the gate — it posts nothing, so it works anywhere.
- **Builtins only:** everything `hook/cli.ts` imports must be `node:*` or relative (a test walks
  the graph), so it runs without `node_modules`.

## Transcript facts it relies on

- `~/.claude/projects/<cwd-slug>/<uuid>.jsonl`; stdin's `transcript_path` names it.
- One API response is several `assistant` entries (one per content block) repeating the same
  `message.usage`: count once per `message.id`. `<synthetic>` entries are the CLI's, not API calls.
- Subagents write `<uuid>/subagents/agent-<id>.jsonl` (`isSidechain: true`); the main transcript
  carries none of their usage.
- No entry carries a cost, so cost is always alfred's computation.
