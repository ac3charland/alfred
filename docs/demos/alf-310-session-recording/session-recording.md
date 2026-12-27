---
branch: alf-377/replay-310-sonnet-high
---

# ALF-310 — a session records its own metrics

*2026-12-27T06:35:44.679Z*

A cloud session's hooks write its own `code_sessions` row: the prompt as sent, the starting commit, tokens per model (main thread and subagents) and the subagent count. alfred prices the tokens from Anthropic's pricing page, which the Worker re-reads daily. The hook's settings are committed as `tools/session-ledger/src/hook/settings-hooks.json`; they are **not** merged into `.claude/settings.json` on this branch, so no session records itself yet. Everything below runs on invented fixtures.

## 1 · What the hook would send
A throwaway repo and transcript (a main thread whose one response spans two entries, a meta entry before the prompt, a CLI error entry, two subagents). `--dry-run` prints the body instead of posting it: the prompt verbatim, usage counted once per message, main thread apart from subagents, and no cost.

```bash
D=/tmp/alf-310-demo; rm -rf $D; mkdir -p $D
node --no-warnings docs/demos/alf-310-session-recording/world.mjs $D
export TMPDIR=$D CLAUDE_CODE_REMOTE_SESSION_ID=cse_01FixtureRecorded CLAUDE_PROJECT_DIR=$D/repo ALFRED_BASE_URL=https://alfred.example.com
node --no-warnings tools/session-ledger/src/hook/cli.ts session-start --dry-run | sed -E "s/[0-9a-f]{40}/<sha>/; s/(session_created_at\": )\"[^\"]*\"/\1\"<now>\"/"
printf "{\"transcript_path\":\"%s\"}" $D/projects/transcript.jsonl | node --no-warnings tools/session-ledger/src/hook/cli.ts stop --dry-run
```

```output
{
  "event": "session-start",
  "session_id": "session_01FixtureRecorded",
  "repo": "ac3charland/alfred",
  "base_sha": "<sha>",
  "builder_sha": "<sha>",
  "session_created_at": "<now>",
  "warnings": []
}
{
  "event": "stop",
  "session_id": "session_01FixtureRecorded",
  "repo": "ac3charland/alfred",
  "session_created_at": "2026-10-03T09:12:40.123Z",
  "base_sha": "1a53004ba5c3d4b21793ec7d3956dcd84f559061",
  "builder_sha": "529a3346a3b28fb2fea39c50132b4f450f34cd90",
  "prompt": "ALF-310: a fixture story\n\nImplement it, following `.claude/skills/implement-spec/SKILL.md`.",
  "skills": [
    {
      "path": ".claude/skills/implement-spec/SKILL.md",
      "blob_sha": "faf05b438d9dd1ffe9ccd91f3238c5b2d56e6fd3"
    }
  ],
  "ref": "ALF-310",
  "model": "claude-opus-5-5",
  "served_model": "claude-opus-5-5",
  "effort_level": "high",
  "input_tokens": 22,
  "output_tokens": 1320,
  "cache_read_tokens": 3100,
  "cache_write_tokens": 740,
  "subagent_count": 2,
  "usage_by_model": {
    "main": {
      "claude-opus-5-5": {
        "requests": 2,
        "input": 5,
        "output": 1200,
        "cache_read": 3000,
        "cache_write_5m": 100,
        "cache_write_1h": 600,
        "web_search": 1
      }
    },
    "subagents": {
      "claude-haiku-4-5-20251001": {
        "requests": 1,
        "input": 10,
        "output": 50,
        "cache_read": 100,
        "cache_write_5m": 40,
        "cache_write_1h": 0,
        "web_search": 0
      },
      "claude-sonnet-5-5": {
        "requests": 1,
        "input": 7,
        "output": 70,
        "cache_read": 0,
        "cache_write_5m": 0,
        "cache_write_1h": 0,
        "web_search": 0
      }
    }
  },
  "warnings": []
}
```

## 2 · It never disturbs the session
Outside alfred's cloud environment (no `ALFRED_BASE_URL`) it does nothing. A failed write prints nothing, exits 0 and leaves one line in a local log.

```bash
D=/tmp/alf-310-demo
export TMPDIR=$D CLAUDE_CODE_REMOTE_SESSION_ID=cse_01FixtureRecorded CLAUDE_PROJECT_DIR=$D/repo
unset ALFRED_BASE_URL NODE_USE_ENV_PROXY
printf "{\"transcript_path\":\"%s\"}" $D/projects/transcript.jsonl | node --no-warnings tools/session-ledger/src/hook/cli.ts stop 2>&1
echo "gate shut: exit $?"
export ALFRED_BASE_URL=http://127.0.0.1:59999
printf "{\"transcript_path\":\"%s\"}" $D/projects/transcript.jsonl | node --no-warnings tools/session-ledger/src/hook/cli.ts stop 2>&1
echo "app unreachable: exit $?"
sed -E "s/^[^ ]+/<time>/" $D/alfred-session-ledger/hook.log
```

```output
gate shut: exit 0
app unreachable: exit 0
<time> · stop · session_01FixtureRecorded · TypeError ECONNREFUSED
```

## 3 · Priced by alfred, and safe from the backfill
On a throwaway Postgres with every migration applied: the hook's body from the contract fixture goes through `record_code_session`, then the Worker's real daily cron reads the pricing page (the 2026-09-24 fixture) and prices it, printing its one `model prices:` line each day. Last, a backfill row for the same session: the hook's prompt, tokens and cost stay, and the PR fields land.

```bash
node --no-warnings --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-310-session-recording/ledger.mjs
```

```output
# 1. the hook writes, before alfred has any prices
  prompt_source  recorded
  ref            ALF-310
  output_tokens  1320
  subagent_count 2
  cost_usd       null
  warnings       ["price_unknown"]

# 2. first daily tick: the 2026-09-24 page lacks claude-sonnet-5-5, one of the subagents
model prices: appended · 18 models, 18 changed (claude-fable-5, claude-fable-5-1, claude-haiku-3-5, claude-haiku-4-5, claude-mythos-5, claude-mythos-5-1, claude-opus-4, claude-opus-4-1, claude-opus-4-5, claude-opus-4-6, claude-opus-4-7, claude-opus-4-8, claude-opus-5, claude-opus-5-5, claude-sonnet-4, claude-sonnet-4-5, claude-sonnet-4-6, claude-sonnet-5) · repriced 0 sessions
  cost_usd       null
  warnings       ["price_unknown"]

# 3. next day the page lists it: its launch price reaches back to this session
model prices: appended · 19 models, 1 changed (claude-sonnet-5-5) · repriced 1 session
  cost_usd       0.030954
  warnings       []

# 4. nothing changed
model prices: unchanged · 19 models · repriced 0 sessions

# 5. a page with a cache read priced above input is refused
model prices: rejected (ordering violated: Claude Opus 5) · kept <date of the last append> table
  cost_usd       0.030954

# 6. the backfill arrives with its own guesses, and the PR outcome only it knows
  prompt         ALF-310: a fixture story
  output_tokens  1320
  cost_usd       0.030954
  launch_lane    implementation
  pr_number      7
  pr_state       merged
  warnings       ["builder_changed_near_start"]
```

## A limit found on today's page
The live page lists Claude Haiku 5.5 twice, at two prices by prompt length. Token totals can't say which applied, so the parser leaves that model out and a session that used it reads `price_unknown` rather than a guess.
