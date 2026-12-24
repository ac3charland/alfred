---
branch: claude/kind-hamilton-9utdy5
---

# Hold PRs in agent review out of the merge path

*2026-12-24T19:31:25.580Z*

Implementation, skip-refinement and bug PRs now open as drafts. GitHub won't merge a draft, and the story waits in a new **Agent Review** lane until the agent's review round marks the PR ready.

Spec: [ALF-300](../../specs/archive/ALF-300.html). Its criteria carry no ids, so they are quoted.

## Coverage

| Criterion | Shown by |
| --- | --- |
| "opened as a draft moves its story to `in_agent_review` and records `implementation_pr_url`" | [The webhook](#the-webhook) |
| "`ready_for_review` event moves an `in_agent_review` story to `ready_for_review`" | [The webhook](#the-webhook) |
| "`converted_to_draft` event moves a `ready_for_review` story to `in_agent_review`" | [The webhook](#the-webhook) |
| "non-draft implementation PR, or one with no `draft` field, still lands in `ready_for_review`" | [The webhook](#the-webhook) |
| "Spike, refinement and epic PRs behave exactly as before, whatever their draft flag" | [The webhook](#the-webhook) |
| "'Agent Review' lane between In Development and Ready for Review in every epic row" | [At rest](#at-rest), [Dragging onto the lane](#dragging-onto-the-lane) |
| "a card dragged onto it persists `in_agent_review`" | [Dragging onto the lane](#dragging-onto-the-lane) |
| "no Review PR chip and is absent from Needs human action" | [At rest](#at-rest), [Needs human action](#needs-human-action) |
| "prompts tell the agent to open a draft and to mark it ready last … spike and refinement prompts don't" | [The launch prompts](#the-launch-prompts) |
| "adversarial-review skill's last step is to mark the PR ready" | [The skill and the spec](#the-skill-and-the-spec) |
| "code-module spec's transition table and lane list match" | [The skill and the spec](#the-skill-and-the-spec) |
| Review focus: "delivered after the merge → the story stays `done`" | [The webhook](#the-webhook) |
| Review focus: "blocked story whose PR is marked ready → it stays blocked" | [The webhook](#the-webhook) |
| Review focus: "draft PR closed unmerged → … `ready_for_dev`" | [The webhook](#the-webhook) |
| Review focus: "spike PR opened as a draft → `ready_for_review`" | [The webhook](#the-webhook) |
| Review focus: "batch PR naming several refs → every matched story moves" | [The webhook](#the-webhook) |

## At rest

The live app. ALF-301's agent is still reviewing its PR: the PR is on record, but the card has no **Review PR** chip. ALF-298, one lane on, does.

![](agent-review-gate-image-1.png)

Every lane at once, from the new `Code/Board › AgentReview` story (its new baseline). The four existing desktop board baselines are regenerated too, because the new lane now sits at their clipped right edge. That moved less than the gate's 1% threshold, so there is no diff image for them.

![](agent-review-gate-image-2.png)

## Needs human action

The same two review-stage stories: only the one that is ready is listed.

![](agent-review-gate-image-3.png)

## Dragging onto the lane

Before: ALF-298 is ready, with its chip. Both epics carry the lane.

![](agent-review-gate-image-4.png)

Over Agent Review, the lane lights up as a drop target.

![](agent-review-gate-image-5.png)

Dropped, then the page reloaded: the state was stored, and the chip is gone.

![](agent-review-gate-image-6.png)

## The webhook

Signed deliveries replayed against the shipping Worker entrypoint. The table is an in-memory stand-in that honours the `factory_state` filter on each PATCH, so a late or blocked flip really does match nothing.

```bash
node --no-warnings docs/demos/agent-review-gate/webhook-replay.mjs
```

```output

The gate: draft, reviewed, handed back, merged
  start                              ALF-301 in_development
  opened · draft: true               ALF-301 in_agent_review   (200, matched [ALF-301], implementation_pr_url recorded)
  ready_for_review · draft: false    ALF-301 ready_for_review   (200, matched [ALF-301])
  converted_to_draft · draft: true   ALF-301 in_agent_review   (200, matched [ALF-301])
  ready_for_review · draft: false    ALF-301 ready_for_review   (200, matched [ALF-301])
  closed · merged: true              ALF-301 done   (200, matched [ALF-301])

A PR that opens ready has no gate
  start                              ALF-301 in_development
  opened · draft: false              ALF-301 ready_for_review   (200, matched [ALF-301], implementation_pr_url recorded)

A payload with no draft field reads as ready
  start                              ALF-301 in_development
  opened                             ALF-301 ready_for_review   (200, matched [ALF-301], implementation_pr_url recorded)

A draft closed unmerged
  start                              ALF-301 in_development
  opened · draft: true               ALF-301 in_agent_review   (200, matched [ALF-301], implementation_pr_url recorded)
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
  opened · draft: true               ALF-301 ready_for_review   (200, matched [ALF-301], implementation_pr_url recorded)
  ready_for_review · draft: false    ALF-301 ready_for_review   (200, no-op for action 'ready_for_review')
  converted_to_draft · draft: true   ALF-301 ready_for_review   (200, no-op for action 'converted_to_draft')

So does a refinement PR
  start                              ALF-301 in_refinement
  opened · draft: true               ALF-301 in_refinement   (200, matched [ALF-301], refinement_pr_url recorded)
  ready_for_review · draft: false    ALF-301 in_refinement   (200, no-op for action 'ready_for_review')
  converted_to_draft · draft: true   ALF-301 in_refinement   (200, no-op for action 'converted_to_draft')

And an epic-refinement PR
  start                              ALF-12 (an epic has no state)
  opened · draft: true               ALF-12 (an epic has no state)   (200, matched [ALF-12], refinement_pr_url recorded)
  ready_for_review · draft: false    ALF-12 (an epic has no state)   (200, no-op for action 'ready_for_review')
  converted_to_draft · draft: true   ALF-12 (an epic has no state)   (200, no-op for action 'converted_to_draft')

And an epic-implementation PR
  start                              ALF-12 (an epic has no state)
  opened · draft: true               ALF-12 (an epic has no state)   (200, no-op for action 'opened')
  ready_for_review · draft: false    ALF-12 (an epic has no state)   (200, no-op for action 'ready_for_review')
  converted_to_draft · draft: true   ALF-12 (an epic has no state)   (200, no-op for action 'converted_to_draft')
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

## The skill and the spec

The last words of the adversarial-review skill, then the code-module spec's new transition rows and lane list.

```bash
tail -n 5 .claude/skills/adversarial-review/SKILL.md; echo; grep -E '^\| .*(as a draft|not a draft|marked ready|converted to draft)' docs/specs/code-module/code-module-spec.md; echo; grep -A1 'In Development`, `Agent Review' docs/specs/code-module/code-module-spec.md
```

```output
**Last, mark the PR ready for review** — `gh pr ready`, or the ready-for-review endpoint your
environment offers. It opened as a draft so nobody could merge code you were still changing; the
flip is what hands it to the human. Do it however the round ended — findings or none, no reviewer
available — and straight after opening if the ticket asked for no review. Never finish with the PR
still a draft.

| `in_development` | implementation PR **opened as a draft** | `in_agent_review` | webhook → Worker records `implementation_pr_url` |
| `in_development` | implementation PR **opened, not a draft** | `ready_for_review` | webhook → Worker records `implementation_pr_url` (no gate: GitHub already lets it merge) |
| `in_development`/`in_agent_review` | implementation PR **marked ready for review** | `ready_for_review` | webhook → Worker, guarded on the From states |
| `in_development`/`ready_for_review` | implementation PR **converted to draft** | `in_agent_review` | webhook → Worker, guarded on the From states |
| `in_development`/`in_agent_review`/`ready_for_review` | bug (fix) PR opened / marked ready / converted to draft / merged / closed-unmerged | *(as implementation)* | webhook → Worker; a bug PR **is** an implementation PR — `phase: implementation`, no new rows |

states (`Needs Refinement`, `In Refinement`, `Ready for Dev`, `In Development`, `Agent Review`,
`Ready for Review`, `Done`); `blocked`/`abandoned` stories surface via a card treatment + a filter toggle, not a default
```
