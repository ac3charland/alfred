---
branch: alf-362/replay-277-a-r1
---

# ALF-277 — a dispatch no longer crashes the open story with “This page couldn’t load”

*2026-12-24T19:43:03.347Z*

**The bug.** Dispatching a story (or any state-only write to `code_items`, e.g. the Worker moving a card after a merge) crashed the open Code page into the root error screen. The trigger was never the Vercel deploy: it was the realtime UPDATE that write fans out.

**Root cause.** Postgres logical decoding does not resend an unchanged out-of-line (TOASTed) column. A merged spec is big enough to be TOASTed, so an UPDATE that touches only `factory_state` ships `spec_markdown` as `unchanged-toast-datum`, and Supabase Realtime omits it from `payload.new`. The code store patched that absence in as `spec_markdown: undefined`, and `SpecView`'s `spec === null || spec.trim()` threw `Cannot read properties of undefined (reading 'trim')`, the exact console error in the report.

Here is the decoder's own output for a state-only UPDATE, from a local Postgres 16 with `wal_level=logical` and `test_decoding` (captured once; it needs a running server, so it is recorded as text rather than re-run):

    table public.code_items: UPDATE: item_id[integer]:1 factory_state[text]:'in_development' spec_markdown[text]:unchanged-toast-datum

**The fix.** Both realtime handlers in `lib/stores/code-store.tsx` (`code_items` → story, `epics` → epic spec) now pass their patch through `deliveredOnly`, which drops keys the payload didn't carry. An omitted column means *unchanged*, so the stored value stays. A delivered `null` still applies.

The journey below is driven through the real app with the e2e realtime stub: the story modal is open on `/code/p1?story=ALF-281`, then one `code_items` UPDATE arrives carrying every column **except** `spec_markdown`, as Realtime delivers a dispatch.

**1. Before:** ALF-281 is open in Ready for Dev, with its spec rendered.

![](realtime-toasted-spec-image-1.png)

**2. The same UPDATE, without the fix** (the base commit's store): the whole page drops to the root error boundary, the screen the owner reported.

![](realtime-toasted-spec-image-2.png)

**3. The same UPDATE, with the fix:** the story moves to In Development (chip, status menu, toast) and the spec it didn't resend is still there.

![](realtime-toasted-spec-image-3.png)
