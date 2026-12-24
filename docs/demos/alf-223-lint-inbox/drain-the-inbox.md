---
branch: claude/alf-223-drain-lint-inbox
---

# ALF-223 · Draining the lint-suggestion inbox

*2026-12-24T17:06:58.199Z*

The ALF-223 spike found eleven suggestions in `docs/lint-suggestions/`. This branch acts on every one, so the inbox is empty. Most of the changes are refactors (one `settle` helper, native `toSorted` on an ES2023 lib, an honest worker `Env`), and the tests already cover them. The two behavioral changes are in the gates themselves, so this doc shows those.

**1. The two check:slow gates now share one definition of prose.** Before this branch, a skill-only edit made demo-lint ask for a demo, and three demo folders existed only to satisfy it. Now `docs/**`, the skill library outside `scripts/`, and four root hygiene files count as prose for both `check-scope` and demo-lint. `scope-scenario.sh` commits one change on top of a pinned `main` commit in a throwaway worktree, then asks both gates about it.

```bash
docs/demos/alf-223-lint-inbox/scope-scenario.sh .claude/skills/eslint/SKILL.md --demo-lint
```

```output
$ changed: .claude/skills/eslint/SKILL.md
check-scope: every change on this branch is prose (1 file(s)) — skipping.
check-scope: skipped "echo (the slow package suites would run here)" — set CHECK_SCOPE_ALL=1 to run it anyway.

demo-lint: 0 error(s), 0 warning(s).
```

```bash
docs/demos/alf-223-lint-inbox/scope-scenario.sh .claude/skills/spike/assets/findings-template.html --demo-lint
```

```output
$ changed: .claude/skills/spike/assets/findings-template.html
check-scope: every change on this branch is prose (1 file(s)) — skipping.
check-scope: skipped "echo (the slow package suites would run here)" — set CHECK_SCOPE_ALL=1 to run it anyway.

demo-lint: 0 error(s), 0 warning(s).
```

```bash
docs/demos/alf-223-lint-inbox/scope-scenario.sh .gitignore --demo-lint
```

```output
$ changed: .gitignore
check-scope: every change on this branch is prose (1 file(s)) — skipping.
check-scope: skipped "echo (the slow package suites would run here)" — set CHECK_SCOPE_ALL=1 to run it anyway.

demo-lint: 0 error(s), 0 warning(s).
```

A change that runs is still code, even inside a skill:

```bash
docs/demos/alf-223-lint-inbox/scope-scenario.sh .claude/skills/batch-commits/scripts/batch-commit.mjs
```

```output
$ changed: .claude/skills/batch-commits/scripts/batch-commit.mjs
check-scope: 1 code change(s) (e.g. .claude/skills/batch-commits/scripts/batch-commit.mjs) — running the full tier.
(the slow package suites would run here)
```

```bash
docs/demos/alf-223-lint-inbox/scope-scenario.sh frontend/lib/settle.ts
```

```output
$ changed: frontend/lib/settle.ts
check-scope: 1 code change(s) (e.g. frontend/lib/settle.ts) — running the full tier.
(the slow package suites would run here)
```

**2. Lint --fix no longer rewrites code in ways that break it.** These rules are now off or relaxed only where they misfire: `prefer-https` in test files (RFC 5849 signature vectors are exact `http://` bytes), `prefer-add-event-listener` in Playwright support code (a fake WebSocket *implements* `onopen`, so the autofix turned it into self-recursion), and string spread in frontend tests. The restored originals are below. Running both packages' real `lint` scripts, which autofix, leaves them byte-for-byte unchanged:

```bash
grep -n "http://" workers/src/instapaper/oauth.test.ts | head -3; grep -n "this.on[a-z]* = listener" frontend/e2e/support/realtime.ts
```

```output
39:      'http://example.com/request?b5=%3D%253D&a3=a&c%40=&a2=r%20b',
70:      'http://photos.example.net/photos?file=vacation.jpg&size=original',
92:      ['oauth_callback', 'http://printer.example.com/ready'],
100:            this.onopen = listener;
104:            this.onmessage = listener;
108:            this.onclose = listener;
112:            this.onerror = listener;
```

```bash
npm run -s lint -w workers >/dev/null && npm run -s lint -w frontend >/dev/null && test -z "$(git status --porcelain -- frontend workers)" && echo "after lint --fix: nothing under frontend/ or workers/ changed"
```

```output
after lint --fix: nothing under frontend/ or workers/ changed
```

That clean tree is what CI now enforces: the `check-fast` job fails if `check:fast` leaves any tracked or unignored file changed. Until now, an autofixable violation was quietly fixed in CI's throwaway checkout, so it passed and reached `main` unfixed. That is how `history-grid.stories.tsx` drifted, and this branch fixes it too.
