---
branch: alf-362/replay-277-b-r1
---

# ALF-277: a realtime UPDATE no longer erases a story's spec

*2026-12-24T19:43:11.283Z*

**Bug.** After launching a story (or any Worker write to a code_items/epics row), returning to Alfred with the story modal open (`/code/<project>?story=ALF-281`) showed Next's "This page couldn't load", with `TypeError: Cannot read properties of undefined (reading 'trim')` in the console.

**Root cause.** The launch moves `factory_state`; the row's large `spec_markdown` snapshot is untouched. Postgres logical replication omits *unchanged TOASTed* values, so Supabase Realtime's `payload.new` arrives with the `spec_markdown` key **absent**. The store's realtime handler spread that row straight into the story, overwriting the real spec with `undefined`; `SpecView` then ran `spec.trim()` (it only guards `null`) and the render threw. The epic channel had the same flaw. The background deploy was a coincidence: merging a PR is itself a Worker write that fires this echo.

**Fix.** Both realtime handlers now drop columns the payload left out (`withoutOmittedColumns`), so an absent column means "unchanged".

Below, a Realtime-shaped row (no `spec_markdown` key) goes through the store's real projection and reducer, bundled from `frontend/lib/stores/code-store.tsx`.

```bash
cd frontend && ../node_modules/.bin/esbuild ../docs/demos/ALF-277-realtime-toast-omission/realtime-patch.ts --bundle --platform=node --packages=external --tsconfig=tsconfig.json --log-level=error --outfile=node_modules/.cache/alf-277-demo.cjs && node node_modules/.cache/alf-277-demo.cjs
```

```output
payload.new has spec_markdown key: false
raw patch (pre-fix)     : factory_state=in_development spec_markdown=undefined
filtered patch (ALF-277): factory_state=in_development spec_markdown="<!doctype html><html><body>Plan for ALF-281</body></html>"
```
