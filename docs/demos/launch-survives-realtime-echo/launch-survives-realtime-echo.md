---
branch: alf-377/replay-277-sonnet-xhigh
---

# Launching a story no longer takes the page down (ALF-277)

*2026-12-24T21:09:55.171Z*

A launch writes only the story's state. Postgres does not resend a large column that an UPDATE left alone, so the row Realtime delivers has **no `spec_markdown` key**. The store merged that absence over the open story, the spec became `undefined`, and the modal threw `Cannot read properties of undefined (reading 'trim')`.

Decoding a state-only `UPDATE code_items` with `wal2json` (format-version 2) on the real migrations sends every column except `spec_markdown`; the old row carries only `item_id`. The screenshots drive the built app against the mock backend, with the Realtime frame faked to match: the same row minus that key.

**1. A refined story, open.**

![](launch-survives-realtime-echo-image-1.png)

**Before the fix** — press *Implement in Claude Code*, then the echo of that write arrives:

![](launch-survives-realtime-echo-image-2.png)

**After the fix** — the same press and the same echo: the story moves to In Development and keeps its spec.

![](launch-survives-realtime-echo-image-3.png)
