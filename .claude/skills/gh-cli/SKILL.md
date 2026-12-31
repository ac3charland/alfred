---
name: gh-cli
description: >
  Using the GitHub CLI (`gh`) and `gh api`: creating, editing, and commenting on pull requests and
  issues, updating a PR or issue body or title, scripting GitHub over REST, and inspecting a repo's
  webhooks. Use when running `gh pr`, `gh issue`, or `gh api`; when a `gh` body/title edit fails
  with a "Projects (classic)" GraphQL error; when a PR body written from a web/remote session
  shows links as code; or when diagnosing a repo's failing webhook deliveries.
---

# gh CLI skill (alfred)

**Sources:** hit and resolved in-repo (June 2026) while updating PR #7's description;
GitHub Projects-classic sunset notice (github.blog/changelog/2024-05-23-sunset-notice-projects-classic).

## Mental model

`gh` has two backends. **`gh api`** talks to the GitHub **REST** API directly. The
porcelain commands (`gh pr edit`, `gh issue edit`, `gh pr view`, …) mostly go through
**GraphQL**, and some of them fetch fields that GitHub has **deprecated** — notably
`repository.pullRequest.projectCards` (Projects *classic*). When that field errors, the
whole porcelain command can abort.

## The gotcha that bit us: `gh pr edit` fails silently on Projects-classic

Updating a PR body with `gh pr edit <n> --body-file body.md` can print:

```
GraphQL: Projects (classic) is being deprecated ... (repository.pullRequest.projectCards)
```

…and **leave the PR unchanged**. The failure is quiet: `gh pr edit` may still exit 0-ish
and even bump the PR's `updatedAt`, so it *looks* like it worked. It did not.

**Fix — set the body via REST instead of the GraphQL porcelain:**

```bash
# PR body (from a file — avoids all shell-escaping of long markdown)
gh api -X PATCH repos/<owner>/<repo>/pulls/<n> -F body=@body.md

# PR title, or both at once
gh api -X PATCH repos/<owner>/<repo>/pulls/<n> -f title='new title'

# Issue body uses the issues endpoint
gh api -X PATCH repos/<owner>/<repo>/issues/<n> -F body=@body.md
```

`-F field=@file` reads the **file contents** as the field's string value; `-f field='...'`
passes a **literal** string. (Don't use `-F` for a literal that starts with `@` or looks
numeric/boolean — `-F` does type coercion; use `-f` for raw strings.)

## Always verify a body/title edit actually applied

Because the failure mode is silent, never trust the exit code alone — read it back and
grep for a marker you just wrote:

```bash
gh pr view <n> --json body --jq '.body' | grep -q "Status: live and in use" \
  && echo "applied" || echo "NOT applied — retry via gh api"
```

## The gotcha in the web/remote environment: PR writes backtick-wrap URLs

In Claude Code on the web, a PR body written through `gh api` or the GitHub **MCP** tools
(`mcp__github__create_pull_request` / `update_pull_request`) can silently have an
`https://…` URL in the body in **double backticks**, so a Markdown link
`[text](https://github.com/…)` is stored as `[text](``https://…``)` and GitHub renders the
URL as **inline code, not a clickable link** (a bare URL and a reference-style `[id]: https://…`
definition are wrapped too; and ANY angle-bracket tag is stripped entirely — including one
naming an element inside a code span, so `` `<a>` `` posts as an empty code span: write the
element's name in words instead). The body otherwise saves
fine, so it looks like it worked. It is **not** applied on every call — a `create_pull_request`
body with absolute links has come through untouched — so treat it as a risk to design around,
never as a state you can infer from one green result. The `PR body` workflow
(`tools/pr-body-lint`) fails a PR whose description has a double-backticked URL, and re-runs on
every description edit.

**Fix — link the demo's FOLDER with a root-relative `/tree/` path:**

```text
📝 **Demo:** [<demo-folder>](/<owner>/<repo>/tree/<branch>/docs/demos/<demo-folder>)
```

GitHub resolves a leading-`/` href against `github.com`, so this is a real clickable link to the
folder on the head branch, one click from the doc. Dropping the `https://` is not enough: a
`/blob/…md` href to the doc itself gets wrapped in every form — absolute, bare, and
root-relative — so **`npm run demo -- pr-link`'s `/blob/…` output needs converting** to its
folder. Verify with a WebFetch of the PR page (cache-bust with `?cb=N` — WebFetch caches a URL
for 15 min), confirm the demo text is an anchor rather than inline code, and re-post in another
form if it came back wrapped.

**The same writer HTML-escapes `'` and `"` into `&#39;` / `&#34;`.** In prose that's invisible
(the renderer decodes them), but **inside a code span it is not** — CommonMark doesn't resolve
entities in code, so `` `aria-current="true"` `` renders as the literal `aria-current=&#34;true&#34;`.
Keep quotes and apostrophes out of backticks in an MCP-posted body — name the attribute alone, or
put the snippet in a fenced block.

After any such write, read the stored body back (`gh api repos/<o>/<r>/pulls/<n> --jq .body`)
and search it for two backticks in a row.

## Reading a failed Actions run's logs over MCP

`mcp__github__get_job_logs` with `{run_id, failed_only: true, return_content: true}` is the way in,
but it returns the **tail** of each failed job, and `tail_lines` defaults to 500 — for a job with a
service container that's all post-job Docker/`initdb` noise, and the step output that actually
explains the failure has scrolled off the top. Re-fetch the one `job_id` with a **smaller**
`tail_lines` (~150–250) to land on the failing step. Two dead ends to skip:

- `actions_list` with `list_workflow_runs` returns ~250k characters and is rejected for exceeding
  the token limit; it's saved to a file, so parse that with `python3 -c "import json; …"` for the
  run ids, statuses and head SHAs rather than trying to read it.
- `actions_get`'s `get_workflow_run_logs_url` hands back a `results-receiver.actions.githubusercontent.com`
  URL the agent proxy refuses (`curl: (56) CONNECT tunnel failed, response 403`). There is no
  zip-download path from a remote session — stay with `get_job_logs`.

## Unauthenticated REST from a remote session is already rate-limited

A plain `fetch`/`curl` to `api.github.com` from the cloud container can answer **403 with
`x-ratelimit-remaining: 0` on the very first call**: unauthenticated requests are limited per
egress IP, which the container shares. It isn't the proxy and a retry won't help. Send
`GITHUB_TOKEN` when one is set, or fetch what you need through the GitHub MCP tools instead.

## Landing several PRs in a chosen order

`main` requires an up-to-date branch, and the `merge-conflicts` workflow updates **every** behind PR
that has auto-merge on. The fastest CI therefore wins each round, and a code PR loses to docs-only
ones. Keep auto-merge on for the next PR in line only:

```bash
gh api -X DELETE repos/ac3charland/alfred/pulls/<n>/ccr/auto_merge                        # hold
gh api -X PUT repos/ac3charland/alfred/pulls/<n>/ccr/auto_merge -f merge_method=merge     # release
```

## What still works fine (don't over-correct)

Only the project-card-fetching porcelain paths are affected. In this repo these worked
without issue: `gh pr create`, `gh pr comment`, `gh pr view --json <fields>`,
`gh pr list`, `gh api ...`. So reach for `gh api -X PATCH` specifically when an **edit**
of a PR/issue body or title trips the Projects-classic GraphQL error — there's no need to
abandon `gh` porcelain everywhere.

## `author` is a different person on each endpoint

When measuring a repo, decide which "author" you mean before picking an endpoint — the two the
Code dashboard reads disagree, and neither is wrong:

- **Search (`/search/issues`, `author:<login>`)** — who **opened** the pull request.
- **`/repos/{o}/{r}/stats/contributors`** — who **authored the commits**, per Sunday-UTC week
  (`w` seconds, `a` additions, `d` deletions **positive**, unlike `code_frequency`). A commit
  email GitHub maps to no account arrives as `author: null`; `Co-Authored-By` trailers are not
  counted at all.

In an agentic workflow those are different accounts: the owner opens and merges every PR, the
login `claude` authors nearly every commit inside it. So an allowlist built for one endpoint
silently zeroes the other — reusing `PR_RATIO_AUTHORS` (PR openers) on contributor statistics
dropped ~95% of the churn and drew a week holding a 12,000-line PR as 34 lines (ALF-245).

Sanity-check any repo metric against a single merged PR's own `additions`/`deletions` before
trusting the series; the two are a magnitude check, not an identity (contributor statistics
count each commit's diff, a merged PR counts one net diff).

## Inspecting & copying repo webhooks (`gh api .../hooks`)

The Software-Factory Worker turns `pull_request` webhooks into ticket-state transitions, so
**a repo with no (or a failing) webhook is silent — its tickets never advance and nothing
errors.** That's the first thing to check when a whole repo's factory tickets are stuck (see
the repo-setup README's troubleshooting note for the factory framing). Reading hooks needs
**repo admin** (an `admin:repo_hook`-scoped token):

```bash
# Does one point at the Worker's /github/webhook? `last_response.code` 401 = wrong secret/HMAC;
# a 2xx with no recent delivery = the event type isn't subscribed.
gh api repos/<owner>/<repo>/hooks \
  --jq '.[] | {id, url: .config.url, events, active, last_response}'

# Per-delivery history for one hook (id from above) — action, status, timing.
gh api repos/<owner>/<repo>/hooks/<hook_id>/deliveries \
  --jq '.[] | {id, event, action, status_code, delivered_at}'
```

**Copying a hook to another repo — the secret does NOT come with it.** The API never returns
`config.secret` (write-only), so you can't read it off the source; recreate on the destination
and **re-supply the shared secret yourself**, or every delivery fails HMAC (a 401 at the
Worker). Send the body as JSON to sidestep nested-field quoting:

```bash
gh api -X POST repos/<dest-owner>/<dest-repo>/hooks --input - <<'JSON'
{ "name": "web", "active": true, "events": ["pull_request"],
  "config": { "url": "https://<worker-host>/github/webhook",
              "content_type": "json",
              "secret": "<the shared GITHUB_WEBHOOK_SECRET>" } }
JSON
```

## Quick reference

| Task | Reliable command |
|---|---|
| Update PR body | `gh api -X PATCH repos/<o>/<r>/pulls/<n> -F body=@body.md` |
| Update PR title | `gh api -X PATCH repos/<o>/<r>/pulls/<n> -f title='…'` |
| Update issue body | `gh api -X PATCH repos/<o>/<r>/issues/<n> -F body=@body.md` |
| Add a PR comment | `gh pr comment <n> --body-file note.md` (porcelain OK) |
| Read a PR body back | `gh pr view <n> --json body --jq '.body'` |
| Get owner/repo for a path | `gh repo view --json nameWithOwner --jq '.nameWithOwner'` |
| List a repo's webhooks | `gh api repos/<o>/<r>/hooks --jq '.[] \| {url: .config.url, events, last_response}'` |
