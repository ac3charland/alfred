---
branch: claude/gifted-gauss-uvbz2m
---

# ALF-390: a pasted launch gets its session link again

*2026-12-31T05:22:01.285Z*

Claude Code wraps a **pasted** launch prompt in `<pasted_content>` tags before its hooks see it, so the session was recorded with no ticket ref and no launch lane, and nothing linked to it. The record route now reads both through the wrapper (the stored prompt is untouched), a migration fills the rows already recorded, and the refinement and spike prompts ask for the session link in the PR.

Spec: [ALF-390](../../specs/archive/ALF-390.html)

## Coverage

| Criterion | Shown by |
| --- | --- |
| AC1 · a pasted refinement launch is on its ticket during the first turn | [On the ticket](#on-the-ticket) |
| AC2 · its spec row links "Refinement session" to that session | [On the Reader rows](#on-the-reader-rows) |
| AC3 · a pasted spike launch links "Spike session" the same way | [On the Reader rows](#on-the-reader-rows) |
| AC4 · an unwrapped prompt records the same ref and lane as before | [The same journey, fixed](#the-same-journey-fixed) |
| AC5 · the migration fills blank ref and lane, overwrites nothing, and a second run changes nothing | [Sessions already recorded](#sessions-already-recorded) |
| AC6 · spec and spike launch prompts ask for the session link at the end of the PR description | [The same journey, fixed](#the-same-journey-fixed) |
| AC7 · the stored prompt is byte for byte what the hook sent | [The same journey, fixed](#the-same-journey-fixed), [Sessions already recorded](#sessions-already-recorded) |
| AC8 · a session running at deploy is linked after its next turn ends | [The same journey, fixed](#the-same-journey-fixed) |
| AC9 · launch notes that quote a paste tag leave ref and lane unaffected | [The same journey, fixed](#the-same-journey-fixed) |
| AC10 · with two pastes, ref and lane come from the first | [The same journey, fixed](#the-same-journey-fixed) |
| AC11 · typed text then a paste takes no ref from inside the paste | [The same journey, fixed](#the-same-journey-fixed) |
| AC12 · a pasted hand-written "ALF-n:" prompt is on the ticket as "Session", no lane | [On the ticket](#on-the-ticket) |

## Before the fix

`with-app.sh` builds the real Next app over the E2E suite's in-memory Supabase mock and `journey.mjs` posts to the real record route what the hook sends: the wrapped prompt and no ref. A spec in review and a merged spike are seeded, neither PR naming a session.

With the record route as on `main` and no unwrapping, both launches were stored with no ref and no lane, and neither row nor the ticket had a link:

![](pasted-session-links-image-1.png)

![](pasted-session-links-image-2.png)

## The same journey, fixed

The output below is the whole run; the screenshots follow it. From "the same refinement launch, arriving unwrapped" to "…after the next stop", each entry is a write to the real route followed by the row it left (the session already running at deploy is a row seeded as the old server stored it, then sent its next stop). The last lines are what the app's own **Refine** and **Spike** buttons prefill, read from the `q` of the page each opened.

```bash
rm -rf /tmp/alf390/after && docs/demos/ALF-390-pasted-session-links/with-app.sh /tmp/alf390/after
```

````output
rows-before-launch: the ALF-390 row's session links []
rows-before-launch: the ALF-391 row's session links []
a pasted refinement launch, first prompt, no stop yet
  ref "ALF-390" · lane "refinement" · stored prompt is the one sent: true
ticket: ALF-390's session links ["Refinement session Dec 30, 5:01 PM → https://claude.ai/code/session_01PastedSpec"]
a pasted spike launch, first prompt
  ref "ALF-391" · lane "spike" · stored prompt is the one sent: true
rows: the ALF-390 row's session links ["Refinement session → https://claude.ai/code/session_01PastedSpec"]
rows: the ALF-391 row's session links ["Spike session → https://claude.ai/code/session_01PastedSpike"]
a pasted hand-written prompt
  ref "ALF-390" · lane null · stored prompt is the one sent: true
ticket-by-hand: ALF-390's session links ["Session Dec 30, 6:45 PM → https://claude.ai/code/session_01ByHand","Refinement session Dec 30, 5:01 PM → https://claude.ai/code/session_01PastedSpec"]

the same refinement launch, arriving unwrapped
  ref "ALF-390" · lane "refinement" · stored prompt is the one sent: true
launch notes that quote a paste tag
  ref "ALF-390" · lane "refinement" · stored prompt is the one sent: true
two pastes: a spike launch, then a refinement launch
  ref "ALF-391" · lane "spike" · stored prompt is the one sent: true
typed text, then a paste
  ref null · lane null · stored prompt is the one sent: true
already running at deploy, before its next turn ends
  ref null · lane null
…after the next stop
  ref "ALF-390" · lane "refinement" · stored prompt is the one sent: true

ALF-392 · Refine in Claude Code prefills, after the alfred block:
```alfred
alfred-ticket: ALF-392
phase: refinement
spec-path: <path-or-folder-of-the-spec>
```

End the PR description with this session’s own link, `https://claude.ai/code/session_…`, on its own line (your `CLAUDE_CODE_REMOTE_SESSION_ID` with `cse_` replaced by `session_`).
ALF-393 · Spike in Claude Code prefills, after the alfred block:
```alfred
alfred-ticket: ALF-393
phase: spike
spec-path: <path-or-folder-of-the-spec>
```

End the PR description with this session’s own link, `https://claude.ai/code/session_…`, on its own line (your `CLAUDE_CODE_REMOTE_SESSION_ID` with `cse_` replaced by `session_`).
````

## On the ticket

After the pasted refinement launch's first-prompt write, with no stop yet:

![](pasted-session-links-image-3.png)

A pasted hand-written prompt starting "ALF-390:" joins it as a plain "Session":

![](pasted-session-links-image-4.png)

## On the Reader rows

Both rows in Specs & spikes now carry their session link (the `href`s are in the output above):

![](pasted-session-links-image-5.png)

## Sessions already recorded

`repair.mjs` seeds rows into a throwaway Postgres with every migration applied, then runs the migration's SQL over them.

```bash
node docs/demos/ALF-390-pasted-session-links/repair.mjs
```

```output
Before:
  1 pasted refinement    ref null     lane null        prompt as seeded
  2 pasted spike         ref null     lane null        prompt as seeded
  3 pasted by hand       ref null     lane null        prompt as seeded
  4 values already set   ref ALF-7    lane bug         prompt as seeded
  5 typed, then pasted   ref null     lane null        prompt as seeded
  6 never pasted         ref null     lane null        prompt as seeded

After the migration (3 rows updated):
  1 pasted refinement    ref ALF-390  lane refinement  prompt as seeded
  2 pasted spike         ref ALF-391  lane spike       prompt as seeded
  3 pasted by hand       ref ALF-12   lane null        prompt as seeded
  4 values already set   ref ALF-7    lane bug         prompt as seeded
  5 typed, then pasted   ref null     lane null        prompt as seeded
  6 never pasted         ref null     lane null        prompt as seeded

Run again: 0 rows updated
```
