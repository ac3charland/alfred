---
branch: alf-377/replay-277-opus-medium
---

# ALF-277: a realtime UPDATE no longer wipes a story's spec

*2026-12-24T21:05:00.404Z*

**Bug.** After launching a story's session from the open detail modal (`/code/<project>?story=ALF-281`), returning to Alfred showed *This page couldn't load* with `TypeError: Cannot read properties of undefined (reading 'trim')`.

**Root cause.** Launching moves only `factory_state`. Postgres logical replication leaves an *unchanged* out-of-line (TOASTed) column out of the UPDATE record, so the Realtime echo's `payload.new` has no `spec_markdown` key when the spec is large (any HTML plan). The store patched that absent key straight onto the story as `undefined`, and `SpecView`'s `spec === null || spec.trim()` guard crashed the modal. (A background deploy is a coincidence: the merge that triggers it also sends webhook writes, but the crash needs no deploy.)

**Fix.** Both realtime handlers (`code_items` and `epics`) now patch only the fields the record actually carries (`presentFieldsOnly`); a column a write really cleared still arrives as `null` and is applied.

The replay below sends such a record through the store's own projection and reducer:

```bash
cd frontend && JITI_JSX=1 JITI_ALIAS='{"@":"'"$PWD"'"}' ../node_modules/.bin/jiti ../docs/demos/ALF-277-realtime-toast-spec/replay.ts
```

```output
spec length on the wire record: (absent)
factory_state after patch:       in_development
spec length after patch:         5041
SpecView guard `spec.trim()`:    renders the plan
```
