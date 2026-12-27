# The recording hook

How a session writes its own `code_sessions` row (`tools/session-ledger/src/hook/`).

## Contents

- [Running and disabling it](#running-and-disabling-it)
- [What it writes](#what-it-writes)
- [Cost](#cost)
- [Transcript facts it rests on](#transcript-facts-it-rests-on)

## Running and disabling it

- **Wiring:** the `hooks` block in `tools/session-ledger/src/hook/settings-hooks.json`. It runs only
  once that block is merged into `.claude/settings.json`.
- **Gate:** a `cse_…` `CLAUDE_CODE_REMOTE_SESSION_ID` and a non-empty `ALFRED_BASE_URL`, so local
  sessions and forks send nothing. Unset `ALFRED_BASE_URL` to turn it off.
- **Credential:** the proxy adds the ledger key for alfred's host (`NODE_USE_ENV_PROXY=1`).
- **Failures** are silent: one line each in `$TMPDIR/alfred-session-ledger/hook.log`
  (`time · event · session · status or error name`).
- **See what it would send:** `node tools/session-ledger/src/hook/cli.ts stop --dry-run`, with
  `{"transcript_path": "…"}` on stdin.
- The hook imports only `node:*` and relative modules (a test walks the graph): a session may have
  no `node_modules`.

## What it writes

`SessionStart` (startup) records `base_sha` and `builder_sha`; each `Stop` repeats them, rewrites
usage from the transcripts and records the prompt, which the first write freezes. A transcript with
no readable main-thread response sends no usage, so the row's tokens stay null for the backfill. Column ownership between the
hook and the backfill lives in SQL (`record_code_session`, `upsert_code_sessions`, migration
`0050`). PR outcomes, lane, spec and `session_record` still come only from the backfill.

A recorded row has `recorded_at`; its token columns include subagents, and `usage_by_model` splits
them out. A subagent still running after the last turn goes uncounted.

| Warning | Meaning |
| --- | --- |
| `price_unknown` | a model in `usage_by_model` has no price, so `cost_usd` is null |
| `start_unrecorded` | no start state (container re-provisioned): skills and base come from the backfill |
| `subagents_unreadable` | a subagent transcript couldn't be read; its usage is missing |
| `transcript_regressed` | a later recount was smaller and was ignored |

## Cost

alfred prices `usage_by_model`, never the session: the Worker's daily tick reads Anthropic's
pricing page into `model_price_history` and re-prices every recorded row (`wrangler tail` shows one
`model prices:` line). Query with `model_rates(model, at)` and `code_session_cost(usage, at)`.
Deliberately unpriced, so `price_unknown`: fast-mode requests (keyed `<model>/fast`), a model the
page lists at more than one price (length tiers), and any id the page doesn't list. A model priced
before it became tiered keeps that earlier price. Web searches
are counted but not priced.

## Transcript facts it rests on

The format is a CLI internal; re-check these if rows come back empty.

- One API response spans several `assistant` entries (one per content block), each repeating its
  usage: count per `message.id`.
- The CLI's own error entries carry model `<synthetic>`.
- Subagents write `<transcript minus .jsonl>/subagents/**/agent-*.jsonl`; the main file holds none
  of their usage.
- No entry carries a cost.
- The first `user` entry that is neither `isMeta` nor a `tool_result` is the launch prompt.
