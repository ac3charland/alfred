---
branch: alf-377/replay-289-sonnet-high
---

# Reader: further reading — the linked pieces worth reading, sent to the Reader or Instapaper

*2026-12-27T06:23:30.834Z*

A summarised post's overview now ends with a Further reading checklist. The summariser picks by link number from the post's own links; ticked items go to the Reader (saved into Instapaper's To Reader folder) or straight to Instapaper.

## The summariser: numbers in, the post's own URLs out

The model is a stand-in here (no real model judges anything); the eval script, the link numbering and the normalisation are real. The roundup fixture carries chrome, a sponsor, a repeated link, an image link and a hidden link: chrome, the image and the hidden link get no number, and the repeat shares one. The stand-in answers with a number the post never had (99) and a repeat: neither survives.

```bash
node docs/demos/alf-289-further-reading/eval-with-stand-in.mjs
```

```output
=== what the model is handed for the roundup ===

--- post text ---
Tidewater Links #41
Subscribe here
Tidewater Links #41
Odalys Ferran &middot; 6 min read
READ IN APP
Brought to you by
Ballast, the freight dashboard [1] .
The one to read this week is
Rui Sato on why dredging schedules are a commons [2] ,
which rebuilds the whole argument for shared silt surveys from first principles.
A shorter note:
the port authority’s quarterly numbers [3]
show dwell time down 8%.
Worth an hour: a long interview with a harbour pilot [4]
about the judgement calls no sensor makes.
Rui's essay again, for anyone who skipped it:
the dredging commons [2] .
Questions to the mailbag .
Unsubscribe [5]

--- links ---
[1] https://substack.com/redirect/11111111-1111-4111-8111-111111111111
[2] https://substack.com/redirect/22222222-2222-4222-8222-222222222222
[3] https://substack.com/redirect/33333333-3333-4333-8333-333333333333
[4] https://substack.com/redirect/55555555-5555-4555-8555-555555555555
[5] https://substack.com/redirect/66666666-6666-4666-8666-666666666666

=== the picks the stand-in answered with ===

  link 4  An interview with a harbour pilot
  link 99  A link the post never had
  link 2  Why dredging schedules are a commons
  link 2  The same essay again

=== what the summariser stores ===

  further reading
    - Why dredging schedules are a commons — The argument the issue leads on.
      https://substack.com/redirect/22222222-2222-4222-8222-222222222222
    - An interview with a harbour pilot — The judgement calls no sensor makes.
      https://substack.com/redirect/55555555-5555-4555-8555-555555555555
```

## The journey in the app

Seeded post, mock Supabase and a stand-in Instapaper behind the real route. Two links ticked: the section sits last, with its own bar.

![](further-reading-image-1.png)

After **Send to Reader**: both marked In Reader (green), out of the ticking.

![](further-reading-image-2.png)

A third link sent with **Send to Instapaper**: marked In Instapaper (muted).

![](further-reading-image-3.png)

On a 375px phone the bar wraps.

![](further-reading-image-4.png)

## The two states the journey doesn't reach

From the committed Storybook baselines. One send of two fails: the toast says how much landed, and the failed link stays ticked.

![](further-reading-image-5.png)

A deployment without Instapaper credentials: a plain list of links.

![](further-reading-image-6.png)

## Not shown

Nothing here was run against real Instapaper or a real model. Whether Instapaper follows a substack.com redirect wrapper is unverified (noted in docs/specs/epics/ALF-232-notes.md), and the model's judgement is for the owner's eval over real posts.
