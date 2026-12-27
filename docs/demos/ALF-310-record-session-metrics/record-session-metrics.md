---
branch: alf-377/replay-310-opus-medium
---

# ALF-310: sessions record their own ledger rows

*2026-12-27T06:31:51.570Z*

Every alfred cloud session now writes its own `code_sessions` row from a Claude Code hook (`tools/session-ledger/src/hook/`): SessionStart captures the commit it started on, and every Stop re-reads the transcripts and posts the whole picture so far — the first message exactly as sent, tokens per model for the main thread and for subagents, the subagent count. The hook never sends a cost: alfred prices the tokens itself from a dated history of Anthropic's published rates, which the Worker refreshes on its daily tick.

**1. The row a Stop assembles.** A fixture checkout, transcript (with one readable and one unreadable subagent) and SessionStart state file, piped through the real hook with `--dry-run` (prints the row, posts nothing). Note the verbatim prompt, totals that count each API response once (the transcript repeats usage per content block), `usage_by_model` split main/subagents, `subagent_count` 2 with `subagents_unreadable`, skills resolved at the start commit — and no `cost_usd`.

```bash
D=$(mktemp -d) && node docs/demos/ALF-310-record-session-metrics/hook-fixture.mjs "$D" && TMPDIR="$D/tmp" CLAUDE_CODE_REMOTE_SESSION_ID=cse_01Fixture node tools/session-ledger/src/hook/cli.ts stop --dry-run < "$D/stop.json"
```

```output
{
  "event": "stop",
  "session_id": "session_01Fixture",
  "repo": "ac3charland/alfred",
  "warnings": [
    "subagents_unreadable"
  ],
  "session_created_at": "2026-10-03T09:12:40.000Z",
  "prompt": "ALF-9: A fixture story\nFollow `.claude/skills/implement-spec/SKILL.md` and `.claude/skills/jest/SKILL.md`.",
  "skills": [
    {
      "path": ".claude/skills/implement-spec/SKILL.md",
      "blob_sha": "3bba99d87144f3339176602fd984ff365ec4abd1"
    },
    {
      "path": ".claude/skills/jest/SKILL.md",
      "blob_sha": null
    }
  ],
  "ref": "ALF-9",
  "model": "claude-opus-5-5",
  "served_model": "claude-opus-5-6",
  "effort_level": "medium",
  "input_tokens": 45,
  "output_tokens": 450,
  "cache_read_tokens": 7000,
  "cache_write_tokens": 650,
  "subagent_count": 2,
  "usage_by_model": {
    "main": {
      "claude-opus-5-5": {
        "requests": 2,
        "input": 30,
        "output": 300,
        "cache_read": 3000,
        "cache_write_5m": 250,
        "cache_write_1h": 300,
        "web_search": 2
      },
      "claude-opus-5-6": {
        "requests": 1,
        "input": 5,
        "output": 50,
        "cache_read": 3000,
        "cache_write_5m": 0,
        "cache_write_1h": 0,
        "web_search": 0
      }
    },
    "subagents": {
      "claude-haiku-4-5-20251001": {
        "requests": 2,
        "input": 10,
        "output": 100,
        "cache_read": 1000,
        "cache_write_5m": 100,
        "cache_write_1h": 0,
        "web_search": 0
      }
    }
  }
}
```

**2. The gate.** Outside the alfred cloud environment (no `ALFRED_BASE_URL`) the hook reads nothing, posts nothing, prints nothing and exits 0. Same for a session without a `cse_…` id.

```bash
out=$(env -u ALFRED_BASE_URL CLAUDE_CODE_REMOTE_SESSION_ID=cse_01Fixture node tools/session-ledger/src/hook/cli.ts stop < /dev/null 2>&1); echo "exit=$? output=[$out]"; out=$(env -u CLAUDE_CODE_REMOTE_SESSION_ID ALFRED_BASE_URL=https://example.test node tools/session-ledger/src/hook/cli.ts stop < /dev/null 2>&1); echo "exit=$? output=[$out]"
```

```output
exit=0 output=[]
exit=0 output=[]
```

**3. Recording, pricing and the backfill, against a real Postgres.** The script boots the database package's throwaway cluster with every migration applied, then plays the three writers in the order a real session meets them: the hook's session-start and stop writes (the contract body from step 1) through `record_code_session` while the price history is empty — tokens kept, `cost_usd` null, `price_unknown`; the Worker's daily refresh, i.e. the real page parser over the committed pricing-page fixture into `append_model_prices`, which appends the table and re-prices the row (Opus 5.5/5.6 at $4/$5/$8/$0.20/$20 and Haiku 4.5's snapshot id at its base rates give $0.012725); then a backfill run carrying a rebuilt prompt, a different base, bigger token counts and a cost, which keeps every recorded column and fills only the PR fields.

```bash
node docs/demos/ALF-310-record-session-metrics/ledger-flow.mjs
```

```output

1. The hook recorded start + one turn; the price history is still empty:
  prompt_source     "recorded"
  prompt            "ALF-9: A fixture story"
  skills            2
  base_is_recorded  true
  output_tokens     "450"
  subagent_count    2
  cost_usd          null
  warnings          ["price_unknown","subagents_unreadable"]
  pr_number         null
  pr_state          null
  launch_lane       null
  recorded          true

2. The daily refresh parses the page and appends it: {"appended":true,"models":23,"repriced":1}

   …and the recorded row is priced at the rates in effect for it:
  prompt_source     "recorded"
  prompt            "ALF-9: A fixture story"
  skills            2
  base_is_recorded  true
  output_tokens     "450"
  subagent_count    2
  cost_usd          "0.012725"
  warnings          ["subagents_unreadable"]
  pr_number         null
  pr_state          null
  launch_lane       null
  recorded          true

3. A backfill run: recorded prompt, skills, base, usage and cost kept; PR fields filled:
  prompt_source     "recorded"
  prompt            "ALF-9: A fixture story"
  skills            2
  base_is_recorded  true
  output_tokens     "450"
  subagent_count    2
  cost_usd          "0.012725"
  warnings          ["subagents_unreadable"]
  pr_number         7
  pr_state          "merged"
  launch_lane       "implementation"
  recorded          true
```

The Worker's side of step 3 — one `model prices:` line per daily tick, for appended, unchanged and rejected — and the route's auth/validation matrix are pinned by `workers/src/pricing/refresh.test.ts`, `workers/src/index.test.ts` and `frontend/app/api/code/sessions/record/route.test.ts`.
