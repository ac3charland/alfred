---
branch: alf-382/replay-310-sonnet-medium
---

# ALF-310: sessions record their own metrics

*2026-12-27T19:23:35.076Z*

The hook assembles one row from a session's transcripts. Here it runs over the committed fixture transcript with `--dry-run`, which prints the row and sends nothing: usage counted once per response, split main/subagents, the first prompt verbatim, and no cost. No start state exists in this scratch dir, so it says `start_unrecorded` and sends no base or skills.

```bash
T=$(mktemp -d); echo "{\"transcript_path\":\"tools/session-ledger/src/hook/__fixtures__/session.jsonl\"}" | env -i PATH="$PATH" TMPDIR="$T" CLAUDE_PROJECT_DIR="$PWD" CLAUDE_CODE_REMOTE_SESSION_ID=cse_01Demo ALFRED_BASE_URL=alfred.invalid node tools/session-ledger/src/hook/cli.ts stop --dry-run; rm -rf "$T"
```

```output
{
  "event": "stop",
  "session_id": "session_01Demo",
  "repo": "ac3charland/alfred",
  "session_created_at": "2030-01-02T09:00:00.000Z",
  "prompt": "ALF-9: a fixture story\n\nImplement it, following `.claude/skills/implement-spec/SKILL.md` where present.",
  "ref": "ALF-9",
  "model": "claude-opus-9",
  "served_model": "claude-opus-9",
  "effort_level": "max",
  "input_tokens": 25,
  "output_tokens": 250,
  "cache_read_tokens": 4000,
  "cache_write_tokens": 670,
  "subagent_count": 2,
  "usage_by_model": {
    "main": {
      "claude-opus-9": {
        "requests": 2,
        "input": 15,
        "output": 150,
        "cache_read": 3000,
        "cache_write_5m": 200,
        "cache_write_1h": 400,
        "web_search": 2
      }
    },
    "subagents": {
      "claude-haiku-9-20251001": {
        "requests": 1,
        "input": 3,
        "output": 30,
        "cache_read": 300,
        "cache_write_5m": 30,
        "cache_write_1h": 0,
        "web_search": 0
      },
      "claude-opus-9": {
        "requests": 1,
        "input": 7,
        "output": 70,
        "cache_read": 700,
        "cache_write_5m": 40,
        "cache_write_1h": 0,
        "web_search": 0
      }
    }
  },
  "warnings": [
    "start_unrecorded"
  ]
}
```

The switch: without `ALFRED_BASE_URL` the hook does nothing and says nothing.

```bash
echo "{}" | env -i PATH="$PATH" CLAUDE_CODE_REMOTE_SESSION_ID=cse_01Demo node tools/session-ledger/src/hook/cli.ts stop; echo "exit $?"
```

```output
exit 0
```

The whole chain on a throwaway Postgres with every migration applied (`chain.mjs`): record, price with the Worker's real refresh over committed pricing pages (appended, unchanged, rejected, and a page with a model tiered by prompt size), then backfill over the recorded row.

```bash
node --no-warnings --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-310-session-recording/chain.mjs
```

```output

== the hook records a turn before any price is known
{"cost_usd":null,"output_tokens":"250","subagent_count":2,"served_model":"claude-opus-5-5","model":"claude-opus-5-5","prompt_source":"recorded","pr_number":null,"pr_state":null,"warnings":["price_unknown","start_unrecorded"],"prompt":"ALF-9: a fixture story"}

== the daily tick, four times
model prices: appended · 18 models, 18 changed (claude-fable-5, claude-fable-5-1, claude-haiku-3-5, claude-haiku-4-5, claude-mythos-5, claude-mythos-5-1, claude-opus-4, claude-opus-4-1, claude-opus-4-5, claude-opus-4-6, claude-opus-4-7, claude-opus-4-8, claude-opus-5, claude-opus-5-5, claude-sonnet-4, claude-sonnet-4-5, claude-sonnet-4-6, claude-sonnet-5) · repriced 1 sessions
model prices: unchanged · 18 models · repriced 0 sessions
model prices: rejected (header not found) · kept 2026-10-02 table
model prices: appended · 22 models, 5 changed (claude-fable-5-2, claude-mythos-5-2, claude-opus-5-6, claude-sonnet-5-5, claude-sonnet-5-6) · repriced 0 sessions · unpriced (tiered): claude-haiku-5-5

== the same row, priced
{"cost_usd":"0.009849","output_tokens":"250","subagent_count":2,"served_model":"claude-opus-5-5","model":"claude-opus-5-5","prompt_source":"recorded","pr_number":null,"pr_state":null,"warnings":["start_unrecorded"],"prompt":"ALF-9: a fixture story"}

== after a backfill: recorded usage and prompt kept, PR fields filled
{"cost_usd":"0.009849","output_tokens":"250","subagent_count":2,"served_model":"claude-opus-5-5","model":"claude-opus-5-5","prompt_source":"recorded","pr_number":7,"pr_state":"merged","warnings":["start_unrecorded"],"prompt":"ALF-9: a fixture story"}
```

The session-start write, dry-run over a scripted fixture repo (fixed shas): the start commit, the last commit that touched the prompt builders, and the repo. Its timestamp is dropped, being the current time.

```bash
T=$(mktemp -d); npm run -s fixture-repo -w tools/session-ledger -- "$T/repo" >/dev/null && git -C "$T/repo" remote add origin https://github.com/ac3charland/alfred && echo "{}" | env -i PATH="$PATH" TMPDIR="$T" CLAUDE_PROJECT_DIR="$T/repo" CLAUDE_CODE_REMOTE_SESSION_ID=cse_01Demo ALFRED_BASE_URL=alfred.invalid node tools/session-ledger/src/hook/cli.ts session-start --dry-run | grep -v session_created_at; rm -rf "$T"
```

```output
{
  "event": "session-start",
  "session_id": "session_01Demo",
  "repo": "ac3charland/alfred",
  "base_sha": "a50adf3ee6531d7f6e02bc35ac346397924932cd",
  "builder_sha": "9c9c7d233ab7ccd047b1857649d2abe1c3eb52f7",
  "warnings": []
}
```
