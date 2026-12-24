---
branch: claude/lucid-allen-c9urdq
---

# Reader auto-pick: a small model chooses Essay or Roundup for each post

*2026-12-24T19:15:18.208Z*

A publication's summary kind is now a pin. With no pin (Auto-pick, the default) a small model reads each post just before it is summarised and answers essay or roundup. It can never answer alerts. A failed pick falls back to an essay in the same tick, and the post says so.

**The tick.** One real `runReaderTick` over four waiting posts, with Supabase and the model API stubbed; the picks are canned, so this shows the plumbing and not the model's judgement. A roundup is picked, an essay is picked, a pick that gets a 529 (and its one retry) falls back to an essay, and the publication pinned to Alerts is never asked about. The failed pick is reported apart from the tick's failures.

```bash
node docs/demos/reader-auto-pick/tick-harness.mjs
```

```output
model calls, in order:
  claude-haiku-5-5  pick       "Gridwork 212: ten links" → roundup
  claude-sonnet-5   summarise  "Gridwork 212: ten links" as roundup
  claude-haiku-5-5  pick       "The case for the grain ledger" → essay
  claude-sonnet-5   summarise  "The case for the grain ledger" as essay
  claude-haiku-5-5  pick       "Why downtowns went quiet" → 529 overloaded
  claude-haiku-5-5  pick       "Why downtowns went quiet" → 529 overloaded
  claude-sonnet-5   summarise  "Why downtowns went quiet" as essay
  claude-sonnet-5   summarise  "Everything 20% off" as alerts

stored:
  post-1  Gridwork (Auto-pick): done, summary_kind=roundup, summary_kind_pick=picked
  post-2  Harborline (Auto-pick): done, summary_kind=essay, summary_kind_pick=picked
  post-3  Quiet Cities (Auto-pick): done, summary_kind=essay, summary_kind_pick=failed
  post-4  Dealroom (alerts): done, summary_kind=alerts, summary_kind_pick=null

summarised 4; failures []
pick failures ["post post-3: transport: 529 {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}"]
```

**The card.** A pinned publication's picker offers all four settings without scrolling.

![](reader-auto-pick-image-1.png)

Choosing Auto-pick clears the pin. After a reload the card still says Auto-pick.

![](reader-auto-pick-image-2.png)

The same picker at phone width.

![](reader-auto-pick-image-3.png)

**Adding a sender.** The candidate's Add as menu lists Auto-pick first…

![](reader-auto-pick-image-4.png)

…and choosing it puts the sender on the roster as Auto-pick.

![](reader-auto-pick-image-5.png)

**The stamp.** A picked post's overview says `auto-picked` beside the prompt that wrote it.

![](reader-auto-pick-image-6.png)

A failed pick says `auto-pick failed`, and names the essay prompt it fell back to.

![](reader-auto-pick-image-7.png)

**Checking picks before trusting them.** `--pick-only` prints one line per post and never summarises. Here the committed fixtures run against a canned stand-in model; the owner's own run is `npm run eval:reader -w workers -- --pick-only --query "from:substack.com newer_than:30d" --limit 40`.

```bash
node docs/demos/reader-auto-pick/pick-only.mjs
```

```output
reader eval — 6 fixtures, model claude-haiku-5-5, picks only

essay    Harborline’s Grain Ledger 🤝 the berth telemetry
essay    Ten links, one argument
essay    Notes from the third week
essay    Your weekly Substack digest
essay    Pell Marrow liked Berth 9 at midnight
roundup  Gridwork 212: three new evals, and a robot that folds

calls received: 6 picks, 0 summaries
```

**Snapshots that moved** (before, difference, after): a fourth card shows the Auto-pick chip, and both menus gain Auto-pick. The kind-picker story is now captured on the picker alone, because the wider picker opens past this frame's edge.

![](reader-auto-pick-image-8.png)

![](reader-auto-pick-image-9.png)

![](reader-auto-pick-image-10.png)
