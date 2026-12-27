---
name: llm-evaluation
description: >
  Covers evaluating Claude Code coding sessions — how models, effort levels, launch prompts and
  subagent setups perform: the code_sessions ledger, the hook that records sessions into it, their
  pricing, experiment design, and backfilling with tools/session-ledger. Use when choosing a model
  or effort default, costing a lane, judging a prompt or review change, or when a session's row is
  missing. Trigger on: "evaluate models", "LLM eval", "session cost", "effort level", "A/B the
  prompt", "replay a ticket", "session ledger", "code_sessions", "backfill the ledger", "recording hook",
  "model_price_history". Not for the Worker's LLM features (classifier, comms, reader): use their
  eval:* scripts.
---

# LLM evaluation — measuring coding sessions

## Contents

**This file**

- [The question this answers](#the-question-this-answers)
- [The data: `code_sessions`](#the-data-code_sessions)
- [Pick the instrument for the question](#pick-the-instrument-for-the-question)
- [Reading the numbers honestly](#reading-the-numbers-honestly)
- [Running an experiment](#running-an-experiment)

**Bundled resources**

- **references/**
  - [recording.md](./references/recording.md) — the hook every cloud session records itself with:
    what it writes when, who owns each column, prices, disabling and debugging it, its warning codes
  - [backfill.md](./references/backfill.md) — the run procedure that (re)seeds `code_sessions`
    from history: collecting session records with subagents, verifying them, `build`, `push`,
    `report`, and its warning codes
  - [replay.md](./references/replay.md) — rebuilding one merged ticket in fresh sessions per arm
    (model, effort, subagent setup): base commit, prompt, pinning effort, `create_session` limits,
    cost, blind judge, replaying a past review round, and archiving the arms

The evidence, power simulations and sources behind this skill are in the ALF-283 spike,
`docs/spikes/ALF-283-evaluating-coding-sessions.html`. Read it before proposing a new instrument. A
worked replay of one ticket, a single Opus agent against a Fable orchestrator with Sonnet
implementers, is in `docs/spikes/ALF-265-opus-vs-fable-orchestrator.html`. Sonnet against Opus as
the reviewer, replayed on three past review rounds, is in `docs/spikes/ALF-266-sonnet-vs-opus-reviewer.html`.
Effort (xhigh against medium, and Opus 5 against 5.5) replayed on a bug and a story is in
`docs/spikes/ALF-312-opus-effort-levels.html`. Medium against high up a ladder of bugs, with five
reruns of the one that split, is in `docs/spikes/ALF-334-medium-vs-high-effort.html`. A skill
present, absent and force-read, on two of those bugs, is in
`docs/spikes/ALF-362-debugging-skill-with-and-without.html`.

## The question this answers

"Should launches default to model X / effort Y / prompt Z / this review setup?" — decided with
evidence from sessions that actually ran, not impressions. Impressions are unreliable: in METR's
randomised trial developers felt 20% faster and measured 19% slower.

## The data: `code_sessions`

One row per Claude Code session that worked on this repo (migrations `0049`, `0050`, `0057`). Cloud
sessions write their own row as they run ([recording.md](./references/recording.md)); the backfill
adds history and everything after the session (PR outcomes):

| Columns | What they are |
| --- | --- |
| `configured_model`, `model`, `served_model`, `effort_level` | what was picked, and what actually served the last turn (a fallback shows as a mismatch) |
| `cost_usd`, `*_tokens` | API-equivalent cost and tokens. Recorded rows: whole-session totals, subagents included as far as their transcripts show (`subagent_usage_partial` when not; no cost then), priced by alfred from `model_price_history`. Backfill-only rows (`recorded_at` null): the session record's, which includes subagents |
| `usage_by_model`, `subagent_count`, `recorded_at` | recorded rows only: tokens per model split main thread vs subagents, and the last hook write |
| `launch_lane`, `ref` | which launch prompt started it: read from the recorded prompt, replaced by the PR's `alfred` block once the backfill infers one |
| `pr_state`, `pr_*_at`, `human_commits_after_open` | the outcome: merged or not, and owner rework after the PR opened |
| `prompt`, `prompt_source`, `builder_sha`, `spec_*`, `skills` | the launch prompt, spec and skills as of `base_sha` (main at session start); `builder_sha` groups rows by prompt version |
| `warnings` | why any value above is null — filter on them rather than trusting a null |
| `session_record` | the raw record, so a new metric can be derived in SQL without refetching |

`prompt_source = 'recorded'` is the first message exactly as sent; `'reconstructed'` means rebuilt
from history with today's ticket text: treat it as "very likely", never as observed. Query the live table through `npm run psql -w database -- -c
"<sql>"` (see the supabase skill when Postgres egress is blocked), or run `report` over the NDJSON
a backfill wrote to the scratchpad.

## Pick the instrument for the question

| Question | Instrument | Status |
| --- | --- | --- |
| Effort or model default for a lane | the ledger: cost per lane, rework as the guardrail | ledger exists |
| Did a launch-prompt instruction help | randomised arms by ticket-ref hash in `links.ts`, recorded at launch | prompts recorded; arms not built |
| Which reviewer model or brief | an offline defect-recall bench (real escaped bugs + surviving Stryker mutants) on `claude plugin eval` | not built; ALF-266 replayed 3 review rounds by hand |
| Epic orchestration | a structured case review of each epic session | manual |
| Where two arms differ on one ticket (a case study, not a decision) | a paired replay: [replay.md](./references/replay.md) | manual; ALF-265 ran one |
| A high-stakes model-default change the ledger can't bound | a ticket-replay bench (Harbor) | reserved: costly |

Prefer the cheapest instrument that can resolve the question. Don't score PRs with an LLM judge
when the real outcome (merged, reworked, a fix filed) is free ground truth.

## Reading the numbers honestly

- **Compare within a lane.** Lanes differ several-fold in cost; a pooled comparison measures the lane mix.
- **History is observational.** The model was chosen per ticket, so a model's past cost is a prior,
  not a result. Only randomised assignment licenses "X is cheaper".
- **Cost is the tail.** Report median and p90 (the `report` command does), and look at outliers
  individually: one session has cost 45× the median.
- **Small n.** About 45 implementation launches a month: a halving of cost shows up in ~2 months;
  a 20-point quality gap needs ~80 sessions per arm. So the working decision rule is cost-first
  non-inferiority — adopt the cheaper arm unless a guardrail (rework, red CI, escaped bugs) trips.
- **Put an interval on every rate** (Wilson for proportions) and use paired tests when two arms
  answer the same items.
- **Include no-PR sessions.** About a third of sessions never open a PR; a PR-only view is survivorship.
- **Review findings are not reviewer value.** A reviewer asked to find gaps reports some; value is
  recall on known bugs and precision on findings you agree with.

## Running an experiment

1. Write the question, the arms, the primary outcome (merged without rework) and the decision rule
   **before** looking at any data.
2. Assign arms by a stable hash of the ticket ref, never by choice, and record the assignment.
3. Analyse by the assigned arm (intention to treat), within lane, with intervals.
4. Read a sample of transcripts from each arm: the numbers say where to look, not why.
