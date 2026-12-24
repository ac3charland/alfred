---
branch: claude/kind-hamilton-9utdy5
---

# Hold PRs in agent review out of the merge path (ALF-300)

*2026-12-24T18:50:11.376Z*

Implementation, skip-refinement and bug PRs now open as drafts. GitHub won't merge a draft, and the story waits in a new **Agent Review** lane until the agent's review round marks the PR ready.

## The board

The live app: ALF-301's agent is still reviewing its PR. The PR is on record, but the card has no **Review PR** chip; ALF-298, one lane on, does.

![](agent-review-gate-image-1.png)

The same two review-stage stories in **Needs human action**: only the one that is ready is listed.

![](agent-review-gate-image-2.png)

The lane is an ordinary drop target. Here ALF-301 was dragged out by hand (the way out if an agent dies) and the page reloaded, so the move is stored.

![](agent-review-gate-image-3.png)

Every lane at once, from the new `Code/Board › AgentReview` story. This is its new baseline. The four existing desktop board baselines are regenerated too: the new lane now sits at their clipped right edge. That moved less than the gate's 1% threshold, so no diff image was produced for them.

![](agent-review-gate-image-4.png)

## The webhook

Signed deliveries replayed against the shipping Worker entrypoint. The story table is an in-memory stand-in that honours the `factory_state` filter on each PATCH, so a late or blocked flip really does match nothing.

```bash
node --no-warnings docs/demos/agent-review-gate/webhook-replay.mjs
```

```output

The gate: draft, reviewed, handed back, merged
  start                              ALF-301 in_development
  opened · draft: true               ALF-301 in_agent_review   (200, matched [ALF-301])
  ready_for_review · draft: false    ALF-301 ready_for_review   (200, matched [ALF-301])
  converted_to_draft · draft: true   ALF-301 in_agent_review   (200, matched [ALF-301])
  ready_for_review · draft: false    ALF-301 ready_for_review   (200, matched [ALF-301])
  closed · merged: true              ALF-301 done   (200, matched [ALF-301])

A PR that opens ready has no gate
  start                              ALF-301 in_development
  opened · draft: false              ALF-301 ready_for_review   (200, matched [ALF-301])

A payload with no draft field reads as ready
  start                              ALF-301 in_development
  opened                             ALF-301 ready_for_review   (200, matched [ALF-301])

A draft closed unmerged
  start                              ALF-301 in_development
  opened · draft: true               ALF-301 in_agent_review   (200, matched [ALF-301])
  closed · merged: false             ALF-301 ready_for_dev   (200, matched [ALF-301])

Marked ready, but delivered after the merge
  start                              ALF-301 done
  ready_for_review · draft: false    ALF-301 done   (200, matched [])

A blocked story stays blocked
  start                              ALF-301 blocked
  ready_for_review · draft: false    ALF-301 blocked   (200, matched [])
  converted_to_draft · draft: true   ALF-301 blocked   (200, matched [])

One PR, several stories: the guard applies to each
  start                              ALF-301 in_agent_review, ALF-302 in_agent_review, ALF-303 blocked
  ready_for_review · draft: false    ALF-301 ready_for_review, ALF-302 ready_for_review, ALF-303 blocked   (200, matched [ALF-301, ALF-302])

A spike PR ignores the draft flag
  start                              ALF-301 in_development
  opened · draft: true               ALF-301 ready_for_review   (200, matched [ALF-301])
  ready_for_review · draft: false    ALF-301 ready_for_review   (200, no-op for action 'ready_for_review')
  converted_to_draft · draft: true   ALF-301 ready_for_review   (200, no-op for action 'converted_to_draft')
```

## The launch prompts

What tells the agent to open a draft and to mark it ready last. The lanes that run no review round say nothing about drafts.

```bash
node --no-warnings docs/demos/agent-review-gate/launch-prompts.mjs
```

````output
=== implementation: opening the PR ===
When done, open a pull request as a DRAFT whose description carries this machine-readable block verbatim — a CI check enforces it, so reproduce the fence exactly:

```alfred
alfred-ticket: ALF-301
phase: implementation
spec-path: docs/specs/ALF-301.html
```

Opening it as a draft overrides any default to open pull requests ready for review: the draft is what keeps it unmergeable while your review round runs.


=== implementation: the review step's last words ===
Last, mark the PR ready for review (`gh pr ready`, or the ready-for-review endpoint your environment offers). That flip moves the story to Ready for Review. Do it however the round ended, and straight after opening if the ticket context says no review. Never finish with the PR still a draft.

=== every lane ===
implementation       opens a draft  marks it ready last
skip-refinement      opens a draft  marks it ready last
bug                  opens a draft  marks it ready last
refinement           no draft       -
spike                no draft       -
epic refinement      no draft       -
epic implementation  no draft       -
````
