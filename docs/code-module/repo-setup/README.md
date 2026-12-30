# Software Factory — per-repo setup artifacts

These are the **copy-ready artifacts** that wire a GitHub repository into alfred's
Software Factory (the `code` module — see [`code-module-spec.md`](../../specs/code-module/code-module-spec.md)).
They define the **PR ↔ ticket contract** and the **enforcing GitHub check** that keeps
PRs machine-readable.

> **Status:** This is the **M1 deliverable** — the *artifact definitions*. Actually installing
> them into a project repo (webhook, token, committed Action) is the **credentialed Phase-C
> closeout**, done per-repo in a local high-touch session. Nothing here is active
> in the `alfred` repo itself yet — installing `alfred-frontmatter.yml` into `.github/workflows/`
> would gate *every* PR, including non-factory ones.

## The PR ↔ ticket contract

Every Software-Factory PR (all four phases) carries a **machine-readable fenced block** in its
description, tagged `alfred`. The webhook Worker regexes this block to drive deterministic
ticket-state transitions; there is no Anthropic session API, so **the PR is the only signal**.

````markdown
```alfred
alfred-ticket: ALF-42
phase: refinement
spec-path: docs/specs/ALF-42.html
```
````

| Field | Meaning | Rules |
|---|---|---|
| `alfred-ticket` | The ref(s) this PR advances — story refs, or the **epic's** ref on `epic-refinement`. | One ref, or a **comma-separated list** (`ALF-42, ALF-43`) for a PR closing several stories. Always parsed as a list. |
| `phase` | Which phase the PR belongs to. | `epic-refinement` \| `epic-implementation` \| `refinement` \| `implementation` \| `spike`. The phase alone decides what the Worker patches — the two `epic-` phases carry the **epic's** ref, the other three target the **story**; refs come from one shared per-project counter, so there is no fallback. |
| `spec-path` | Where the long-form document the PR produced (a self-contained HTML plan, or a spike's findings) lives in the repo. | **Required on both refinement phases and on a spike** — declares the path so alfred renders from the *recorded* path, never an inferred one. **Implementation PRs carry it too** so the archive rule (below) knows which spec to retire. |

- An **epic-refinement** PR writes the *epic's* long-lived context/decisions spec (conventionally
  `docs/specs/epics/<EPIC-REF>.html`) and opens with `phase: epic-refinement` + the epic's ref.
  Opening it records `refinement_pr_url` on the epic; merging it records `spec_path` and snapshots
  the spec. Epics have **no lifecycle state**, so a closed-unmerged epic-refinement PR is a **no-op**
  — there is nothing to revert.
- An **epic-implementation** PR is the epic **one-shot**: one session implements everything the
  epic spec describes — dispatching implementer subagents per slice — and opens a single PR with
  `phase: epic-implementation` + the epic's ref and **no `spec-path`** (the epic spec is recorded
  against the epic already, and is never archived). It **records nothing**: an epic has no
  lifecycle state and no implementation-PR column, so merging it moves no card and the human
  archives the epic by hand. The phase still earns its keep by keeping the Worker's routing
  explicit — under `phase: implementation` an epic's ref would be PATCHed against `code_items`,
  where the shared counter only ever issues refs to stories, matching nothing while answering `ok`.
- A **refinement** PR writes the spec artifact and opens with `phase: refinement` +
  `spec-path: docs/specs/<REF>.html`. Merging it moves the story `in_refinement → ready_for_dev` and the
  Worker snapshots the spec.
- An **implementation** PR implements the merged spec and opens with `phase: implementation`. It also
  **archives the now-consumed spec** — git-moving `docs/specs/<REF>.html` to
  `docs/specs/archive/<REF>.html` in the same PR — so the active `docs/specs/` directory only ever
  holds specs still awaiting work. The PR opens **as a draft**, which moves the story
  `in_development → in_agent_review` and keeps GitHub from merging it while the agent runs its
  review round; marking it ready moves it to `ready_for_review`, and merging it to `done`. A PR
  that opens ready (a private repo on GitHub Free can't open drafts) goes straight to
  `ready_for_review`, with no gate.
- A **spike** PR answers a research question and writes a **findings document** — no code, no
  spec — opening with `phase: spike` + `spec-path: docs/spikes/<REF>-<short-slug>.html`. A spike
  reuses the ordinary states: opening the PR moves the story `in_development → ready_for_review`
  (the findings are reviewed like any other change), merging it moves the story to `done` and
  records + snapshots the findings, and closing it unmerged reverts to `ready_for_dev`, where
  the spike launch is offered again. **Merge is the snapshot point**, not open: unlike an
  implementation PR (whose spec was recorded a phase earlier) a spike's document only exists on
  its own PR. Findings are **never archived** — they are long-lived reference material later
  sessions keep reading.

- A **bug** PR fixes a defect on a `Bug: …` story and opens with `phase: implementation` and **no
  `spec-path`** — it needs no phase of its own, because its transitions already *are* an
  implementation PR's: opening as a draft moves the story `in_development → in_agent_review`,
  marking it ready moves it to `ready_for_review`, merging moves it to `done`, and closing it
  unmerged reverts to `ready_for_dev`, where the fix launch is offered again. Like the bypass PR
  it writes no spec — its postmortem under `docs/postmortems/` is a record, not a spec — so there
  is nothing to snapshot and nothing to archive.

> **Archive rule.** The enforcing check **fails an implementation PR whose `spec-path` still
> resolves to a file in the active `docs/specs/` directory** (i.e. the spec was left un-archived).
> The block's `spec-path` keeps pointing at the original active path; the check derives the archive
> location from it. A **skip-refinement** (bypass) PR has no committed spec, so nothing exists at
> `spec-path` and it passes unaffected.

A refinement PR *opening* is a **no-op** for the state machine — the Worker just records
`refinement_pr_url`; back-and-forth happens through PR comments.

## Files in this folder

| File | Copy it to | Purpose |
|---|---|---|
| [`alfred-frontmatter.yml`](alfred-frontmatter.yml) | the project repo's `.github/workflows/alfred-frontmatter.yml` | The enforcing check: fails the PR when the `alfred` block is missing/malformed, when a refinement or spike PR omits `spec-path`, or when an implementation PR leaves its spec un-archived (the archive rule above). Coding agents fix failing checks, so they self-correct. |
| the refinement skill **folder** (`.claude/skills/refinement/` — `SKILL.md` + `assets/`) | the project repo's `.claude/skills/refinement/` | The refinement-guide convention: how a refinement session must write the spec artifact and open its PR, plus the spec template (`assets/spec-template.html`) it copies. The Claude Code refinement prompt references this committed skill. |
| the epic-refinement skill (`.claude/skills/epic-refinement/SKILL.md`) | the project repo's `.claude/skills/epic-refinement/SKILL.md` | The same convention one altitude up: how an epic-refinement session writes the epic's context/decisions spec and opens its PR. The epic launch prompt references this committed skill. |
| the spike skill **folder** (`.claude/skills/spike/` — `SKILL.md` + `assets/`) | the project repo's `.claude/skills/spike/` | The spike-guide convention: how a spike session grounds its research, shapes the findings document, and where that document lives, plus the findings template (`assets/findings-template.html`) it copies. The spike launch prompt references this committed skill; without it a spike session degrades to the prompt's one-line fallback. |
| the bug skill (`.claude/skills/bug/SKILL.md`) | the project repo's `.claude/skills/bug/SKILL.md` | The bug-guide convention: how a bug-fix session reproduces a defect, pins it with a failing test, keeps the fix to its root cause, and runs the postmortem that traces the bug to its originating PR and commits a write-up under `docs/postmortems/`. The bug launch prompt references this committed skill; without it a bug session falls back to the repo's own testing conventions. |
| the adversarial-review skill (`.claude/skills/adversarial-review/SKILL.md`) | the project repo's `.claude/skills/adversarial-review/SKILL.md` | The review-round convention: once an implementation, skip-refinement, or bug-fix PR is open, how the session briefs an Opus review subagent, triages its findings, and records each disposition in the PR description. Those three launch prompts carry the review step themselves and reference this skill for the how. |
| the shepherd skill (`.claude/skills/shepherd/SKILL.md`) | the project repo's `.claude/skills/shepherd/SKILL.md` | The open-PR convention: how a session watches its PR once it's open and fixes CI failures and conflicts, all from events and never on a timer. Every launch prompt references this committed skill; without it a session falls back to the prompt's one-line version. |

## One-time per-repo setup checklist (Phase C — credentialed)

Run once per project repo, in a local session (needs GitHub admin + the Worker secrets):

1. **Commit the enforcing Action.** Copy `alfred-frontmatter.yml` → `.github/workflows/` in the
   project repo and commit it.
2. **Commit the session guides.** Drop the refinement skill **folder** (`SKILL.md` and `assets/`)
   into `.claude/skills/refinement/`, the epic-refinement skill into
   `.claude/skills/epic-refinement/SKILL.md`, the spike skill **folder** into
   `.claude/skills/spike/`, the bug skill into `.claude/skills/bug/SKILL.md`, the
   adversarial-review skill into `.claude/skills/adversarial-review/SKILL.md`, and the shepherd
   skill into `.claude/skills/shepherd/SKILL.md`, and commit them.
   Existing project repos re-copy the shepherd skill, or the whole refinement or spike folder,
   whenever that skill changes — both folders, when the house stylesheet their templates share
   changes.
3. **Add the GitHub webhook.** Repo → Settings → Webhooks → Add webhook:
   - **Payload URL:** the deployed Worker's `POST /github/webhook` route.
   - **Content type:** `application/json`.
   - **Secret:** the shared `GITHUB_WEBHOOK_SECRET` (also set as a Worker secret).
   - **Events:** *Let me select individual events* → **Pull requests** only.
4. **Provision the read token.** Ensure the Worker's fine-grained PAT (`GITHUB_TOKEN`) has
   **Contents: read** on this repo (used to snapshot the document on refinement- or spike-merge).
5. **Smoke test.** Open a real refinement PR carrying the `alfred` block → confirm the Worker
   advances the ticket and snapshots the spec.

> The Worker itself (HMAC verify, frontmatter parse, transition table, spec snapshot) is built in
> **M7**; this checklist is the repo side that pairs with it.

## Troubleshooting: a whole repo's tickets never advance

**Symptom:** every Software-Factory ticket for one project sits in place — PRs open with a
valid `alfred` block and green checks, yet the story never moves (e.g. an implementation PR
that never leaves `in_development`). It affects the *whole repo*, not one PR.

**Cause (in order of likelihood):**

1. **No webhook — step 3 above was never done.** The Worker is purely event-driven: with no
   webhook, GitHub never POSTs the `pull_request` event, so the transition never runs. It fails
   **silently** — nothing errors anywhere, which is exactly why it reads like a code bug.
2. **The webhook exists but deliveries fail.** A wrong/blank secret (HMAC mismatch → the Worker
   returns 401), the wrong Payload URL, or `Pull requests` not selected under Events.
3. **The PRs come from a fork.** The Worker answers 200 but ignores them: only a PR from the repo's own
   branches moves a ticket.

**Diagnose it** (needs repo admin) — list the repo's hooks and check `config.url` +
`last_response`, per the `gh-cli` skill's "Inspecting & copying repo webhooks" section:

```bash
gh api repos/<owner>/<repo>/hooks --jq '.[] | {url: .config.url, events, active, last_response}'
```

No hook pointing at the Worker's `/github/webhook` → run step 3. A hook whose `last_response.code`
is 401 → the secret doesn't match the Worker's `GITHUB_WEBHOOK_SECRET`. Because the secret is
write-only (the API never returns it), fix a mismatch by re-setting it on the hook, not by copying
it from another repo.
