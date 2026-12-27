---
branch: alf-377/replay-289-opus-medium
---

# Reader: a Further reading section for the articles a post links to

*2026-12-27T06:26:17.039Z*

A summarised post's overview gains a **Further reading** checklist: the linked pieces the summariser judged worth reading in full, each with what the post uses it for. Tick some, then **Send to Reader** (saved into Instapaper's "To Reader" folder, which the Reader's To Reader leg already takes in and summarises) or **Send to Instapaper** (saved to Unread).

## 1. The model picks by number; the stored URL is always the post's own

The summariser never writes a URL. A pure pre-pass numbers the post's candidate anchors (dropping only what can never qualify — the post itself, Substack's `redirect/2/` wrappers, the `@author` byline, `app-link`s, image-only and non-http(s) links), marks each number inline where the link sits, and lists the numbers with their URLs after the post. Normalisation maps the model's numbers back to those URLs and drops any number the post doesn't have. Below, over the committed link-roundup fixture: what the model is shown, then what a (hand-written) answer is stored as — the bogus 99 and the repeated pick are gone, and the rest are in link order.

```bash
node --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-289-further-reading/summariser-picks.mts 2>/dev/null
```

```output
prompt version 2

— the post text, lines carrying a link marker —
  berth-scheduling paper [1];
  harbour master [1] runs eighteen months of open telemetry through a scheduling model and
  margins [2], which argues the gains went to shippers and the operators paid for them.
  the routing suite for modern fleets [3].
  2026 tonnage table [4] (one number: up 11%), and a
  terms [5] if you need one.
  Manage your subscription [6] or
  unsubscribe [7].

— the links block —
[1] https://substack.com/redirect/3c1f7a20-5b6e-4d0a-9e41-2a7c6b9d8e10
[2] https://substack.com/redirect/7d2e9b41-0c3a-4f58-b6e7-5a1d2c3e4f60
[3] https://substack.com/redirect/a90b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d
[4] https://substack.com/redirect/5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9
[5] https://substack.com/redirect/b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e
[6] https://substack.com/redirect/0f9e8d7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f
[7] https://substack.com/redirect/e4d3c2b1-a0f9-4e8d-8c7b-6a5f4e3d2c1b

— the model picks (hand-written) —
  link 2: Open data, closed margins
  link 99: An invented link
  link 1: Queueing without a harbour master
  link 1: The same paper again

— stored as overview.further_reading —
  Queueing without a harbour master — The paper the roundup leads with.
    https://substack.com/redirect/3c1f7a20-5b6e-4d0a-9e41-2a7c6b9d8e10
  Open data, closed margins — The best case against the paper.
    https://substack.com/redirect/7d2e9b41-0c3a-4f58-b6e7-5a1d2c3e4f60
```

The eval script prints the same numbered list for every fixture, so a billed run's picks (now printed under `further reading`) can be read against it. Its `--dry-run` over the new roundup fixture:

```bash
npm run eval:reader -w workers -- --fixtures --dry-run 2>/dev/null | sed -n '/^roundup/,$p'
```

```output
roundup
  publication    Orrin Bale from Tidewater Weekly
  title          Links for the week
  author         Orrin Bale from Tidewater Weekly
  canonical URL  https://open.substack.com/pub/tidewater/p/links-for-the-week
  word count     169
  html_extracted true
  links          7
    [1] https://substack.com/redirect/3c1f7a20-5b6e-4d0a-9e41-2a7c6b9d8e10
    [2] https://substack.com/redirect/7d2e9b41-0c3a-4f58-b6e7-5a1d2c3e4f60
    [3] https://substack.com/redirect/a90b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d
    [4] https://substack.com/redirect/5e6f7a8b-9c0d-4e1f-a2b3-c4d5e6f7a8b9
    [5] https://substack.com/redirect/b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e
    [6] https://substack.com/redirect/0f9e8d7c-6b5a-4c3d-9e2f-1a0b9c8d7e6f
    [7] https://substack.com/redirect/e4d3c2b1-a0f9-4e8d-8c7b-6a5f4e3d2c1b
```

## 2. The section, in each of its four states

These are the committed Storybook visual baselines (Docker-pinned renders, gated by `check:slow`). **Picking** — two links ticked; the bar has its own two sends, apart from the wiki's. Each row has a sibling open link (↗), never nested in the checkbox button.

![](further-reading-image-1.png)

**After sends** — one link in the Reader (green, the module's colour), one in Instapaper (muted); neither can be ticked again.

![](further-reading-image-2.png)

**One send failed** — a partial send to the Reader: the link that landed is marked, the one Instapaper didn't answer for stays ticked, and the toast says how many went and why the rest didn't.

![](further-reading-image-3.png)

**No Instapaper** — a deployment without Instapaper credentials: a plain list where each title is the link.

![](further-reading-image-4.png)

A post with no picks, and every post summarised under prompt v1, draws no section at all — no heading, no empty line.

## Not confirmed here
Whether Instapaper's `bookmarks/add` (default `resolve_final_url`) follows a `substack.com/redirect/<uuid>` wrapper and returns the final URL could not be checked from this sandbox — there are no Instapaper credentials here. It is recorded as open in `docs/specs/epics/ALF-232-notes.md`.

## 3. The send, live: the real route against the stand-in Instapaper
The real Next app, booted against the E2E suite's in-memory Supabase and stand-in Instapaper (its `folders/list` answers one "To Reader" folder, id 77). **Send to Reader** looks the folder up and saves each link into it; **Send to Instapaper** saves to Unread with no folder; a link already sent anywhere is never saved again. Every save goes by URL with the summariser's title and note — no content, no tags.

```bash
docs/demos/alf-289-further-reading/with-app.sh 2>/dev/null
```

```output
— Send to Reader: two links —
POST further-reading {"destination":"reader","urls":["https://example.org/papers/sim-to-real-dexterous-manipulation","https://example.com/foldbench/v2-release-notes"]}
  → 200
  attempted 2 · unsent []
  further_sent_reader     ["https://example.org/papers/sim-to-real-dexterous-manipulation","https://example.com/foldbench/v2-release-notes"]
  further_sent_instapaper []

— Send to Instapaper: one link —
POST further-reading {"destination":"instapaper","urls":["https://example.net/essays/why-robotics-evals-dont-transfer"]}
  → 200
  attempted 1 · unsent []
  further_sent_reader     ["https://example.org/papers/sim-to-real-dexterous-manipulation","https://example.com/foldbench/v2-release-notes"]
  further_sent_instapaper ["https://example.net/essays/why-robotics-evals-dont-transfer"]

— A repeat of a link already in the Reader: nothing is saved again —
POST further-reading {"destination":"instapaper","urls":["https://example.org/papers/sim-to-real-dexterous-manipulation"]}
  → 200
  attempted 0 · unsent []
  further_sent_reader     ["https://example.org/papers/sim-to-real-dexterous-manipulation","https://example.com/foldbench/v2-release-notes"]
  further_sent_instapaper ["https://example.net/essays/why-robotics-evals-dont-transfer"]

— What the stand-in Instapaper was sent, in order —
  {"url":"https://example.org/papers/sim-to-real-dexterous-manipulation","title":"The sim-to-real gap in dexterous manipulation","description":"The paper behind the lead item.","folder_id":"77"}
  {"url":"https://example.com/foldbench/v2-release-notes","title":"FoldBench v2 release notes","description":"The eval itself.","folder_id":"77"}
  {"url":"https://example.net/essays/why-robotics-evals-dont-transfer","title":"Why most robotics evals don’t transfer","description":"The essay the issue argues with."}
```
