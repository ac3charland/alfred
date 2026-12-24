---
branch: claude/alf-223-drain-lint-inbox
---

# ALF-223 · Draining the lint-suggestion inbox

*2026-12-24T17:39:59.690Z*

The ALF-223 spike found eleven suggestions in `docs/lint-suggestions/`. This branch acts on every one, so the inbox is empty. Most of the changes are refactors (one `settle` helper, native `toSorted` on an ES2023 lib, an honest worker `Env`), and the tests already cover them. The behavioral changes are in the gates themselves, so this doc shows those.

**1. The two check:slow gates now share one definition of prose.** It covers `docs/**`, the skill library outside `scripts/`, and four root hygiene files. Before this branch, check-scope counted only `docs/**`, so a skill or `.gitignore` edit ran the full Storybook/E2E tier. demo-lint already exempted skill `.md` files, but not skill assets or hygiene files: three demo folders existed only to satisfy it. `scope-scenario.sh` commits one change on top of a pinned `main` commit in a throwaway worktree, then asks both gates about it.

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

**2. demo-lint says when `origin/main` is stale.** A local `origin/main` behind the remote folds trunk's own commits into the branch diff, so a prose-only branch looked like code and was told to write a demo. demo-lint now compares the ref with `git ls-remote` and adds the fetch fix to the error. `stale-ref-scenario.sh` clones from a local bare "remote" whose `main` is three merges ahead of the clone's `origin/main`, commits one change, and runs demo-lint before and after `git fetch`. A prose-only branch is cleared by the fetch:

```bash
docs/demos/alf-223-lint-inbox/stale-ref-scenario.sh .claude/skills/spike/assets/findings-template.html
```

```output
$ changed: .claude/skills/spike/assets/findings-template.html — origin/main three merges behind the remote

docs/demos
  ✗ error [branch-folder] branch "scratch/scenario" has no demo. Capture it in its own folder under docs/demos/ — npm run demo -- init docs/demos/<feature-name>/<name>.md "<title>" records this branch in the doc's front matter automatically. NOTE: your origin/main ref is stale — run git fetch origin main, then re-run; if this branch is really prose-only, the stale ref is why the exemption didn't apply.

demo-lint: 1 error(s), 0 warning(s).
$ git fetch origin

demo-lint: 0 error(s), 0 warning(s).
```

A code branch learns that it owes a demo in the same run, so it doesn't fetch first only to be told afterwards:

```bash
docs/demos/alf-223-lint-inbox/stale-ref-scenario.sh frontend/lib/settle.ts
```

```output
$ changed: frontend/lib/settle.ts — origin/main three merges behind the remote

docs/demos
  ✗ error [branch-folder] branch "scratch/scenario" has no demo. Capture it in its own folder under docs/demos/ — npm run demo -- init docs/demos/<feature-name>/<name>.md "<title>" records this branch in the doc's front matter automatically. NOTE: your origin/main ref is stale — run git fetch origin main, then re-run; if this branch is really prose-only, the stale ref is why the exemption didn't apply.

demo-lint: 1 error(s), 0 warning(s).
$ git fetch origin

docs/demos
  ✗ error [branch-folder] branch "scratch/scenario" has no demo. Capture it in its own folder under docs/demos/ — npm run demo -- init docs/demos/<feature-name>/<name>.md "<title>" records this branch in the doc's front matter automatically.

demo-lint: 1 error(s), 0 warning(s).
```

**3. Lint --fix no longer rewrites code in ways that break it.** These rules are now off or relaxed only where they misfire: `prefer-https` in test files (RFC 5849 signature vectors are exact `http://` bytes), `prefer-add-event-listener` in Playwright support code (a fake WebSocket *implements* `onopen`, so the autofix turned it into self-recursion), and string spread in frontend tests. The restored originals are below. Running both packages' real `lint` scripts, which autofix, leaves them byte-for-byte unchanged:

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

**4. CI fails when the gate rewrites a committed file.** `check:fast` runs `eslint --fix` and `prettier --write`, so in CI's throwaway checkout an autofixable violation got fixed, the job passed, and the violation merged unfixed. That is how `history-grid.stories.tsx` reached `main`, and why every later lint run rewrote it (fixed on this branch). `dirty-tree-scenario.sh` commits that same violation in a scratch worktree, runs frontend lint, then runs the new step's script, read straight from `ci.yml`:

```bash
docs/demos/alf-223-lint-inbox/dirty-tree-scenario.sh
```

```output
$ committed: [data-date="${date}"], the unescaped selector main shipped
$ npm run lint -w frontend   (exit 0: --fix repaired it in this checkout)
$ CI step: Fail if the checks rewrote files
 M frontend/components/habits/history-grid.stories.tsx
diff --git a/frontend/components/habits/history-grid.stories.tsx b/frontend/components/habits/history-grid.stories.tsx
index 1f3fc262..c365c8d7 100644
--- a/frontend/components/habits/history-grid.stories.tsx
+++ b/frontend/components/habits/history-grid.stories.tsx
@@ -185,7 +185,7 @@ const ROUTINE: Habit = {
 
 /** Open a day's sheet the way a thumb does: a tap on its square. */
 async function openDay(canvasElement: HTMLElement, date: string) {
-  const square = canvasElement.querySelector(`[data-date="${date}"] button`);
+  const square = canvasElement.querySelector(`[data-date="${CSS.escape(date)}"] button`);
   if (!(square instanceof HTMLElement)) throw new Error(`no square for ${date}`);
   await userEvent.click(square);
   return screen.findByRole('dialog');
::error::check:fast rewrote these files — run it locally and commit the result
exit 1
```
