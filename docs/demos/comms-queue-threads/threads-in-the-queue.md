---
branch: claude/quirky-heisenberg-9ernzk
---

# The Comms queue triages threads, not messages (ALF-373)

*2026-12-04T20:08:09.324Z*

A thread — one account + thread key, with iMessage chats split at a 6h quiet gap, the same grouping the FYI shelf uses — is now the unit of the ASAP/Today/Whenever queue. Every shot below is the live app driven by Playwright against the in-memory Supabase mock. The seed: a three-message RealPlay email thread (Dana's ASAP ask about the Q3 invoice, then two Today follow-ups from Marco and Dana) plus one unrelated Today chat from Mom.

**At rest.** The three messages collapse to one row in ASAP — the thread's tier is its highest message's tier. The collapsed line is the lead's ask (the newest message in that tier), attributed because the thread has two senders. ASAP counts 1, not 1+2, and the switcher badge counts threads: 2, not 4.

![](threads-in-the-queue-image-1.png)

**Selecting the thread** opens its header verbs — Open in Mail (the lead's link), Make an Inbox item, Not replying, Change tier; no Re-run classifier or Add sender, which are per-message — and lists every message newest first. A message drawn below the thread's tier is tagged with its own (`· Today`).

![](threads-in-the-queue-image-2.png)

**Selecting one message inside the thread** still gives that message its full per-message verbs, unchanged.

![](threads-in-the-queue-image-3.png)

**Change tier → Today on the thread** moves all three messages (each is now owner-judged Today) and records exactly one correction — the lead's, ASAP → Today. The thread re-leads itself: the newest Today message is now its lead, so the collapsed line becomes Dana's revised-invoice note. ASAP drops to 0 and Today holds two threads.

![](threads-in-the-queue-image-4.png)

**Not replying on the thread** (fresh seed) clears all three messages in one write, records no correction, and the badge drops by one thread: 2 → 1.

![](threads-in-the-queue-image-5.png)

**Make an Inbox item on the thread** (fresh seed) creates ONE item, titled with the lead's ask, and clears the other two messages against that same item (the `comm_create_inbox_item` RPC's new `p_also_clear`). The Inbox shows the single item:

![](threads-in-the-queue-image-6.png)

**The morning digest counts threads too.** `digest_facts` now also returns the queued rows (`comms.queue`), and the Worker groups them the same way the view does. The preview below renders the digest's fixture state with a threaded queue: the Q3-invoice thread counts as one ASAP and its line is its lead's ask.

```bash
npm run -s digest:preview -w workers -- threaded --plain
```

```output
Good morning · Saturday, Nov 7
Long-run day, so the shape is: clear Dana’s rehearsal question first, then finish the RealPlay invoice that slipped Thursday before you head out. The Motivic notes are the week’s Rock 1 thread — an hour this afternoon keeps the win condition in reach.

Due · 5
• Send RealPlay October invoice — 2 days late
• Plan Motivic beta — subtask late
• Call the dentist about the crown — 3:00 PM
• Draft Motivic chord-voicing notes
• Pick a post-show bedtime

Comms · 1 ASAP · 3 today · 1 whenever
• ASAP · Dana Whitfield — Needs the Q3 invoice approved before the 5pm billing run.
• Today · Mom — Asking whether you’re coming Sunday — wants a yes or no.
• Today · Priya Raghavan — Waiting on your availability for the Thursday walkthrough.
• Today · Mom — Can you pick up the cake on your way?

Reader · 12 waiting

https://alfred-six-gamma.vercel.app/today
https://alfred-six-gamma.vercel.app/comms
https://alfred-six-gamma.vercel.app/reader
```

Against an RPC that predates `comms.queue` (a Worker deployed ahead of the migration), the digest falls back to the old per-message counts and asks:

```bash
npm run -s digest:preview -w workers -- unthreaded --plain
```

```output
Good morning · Saturday, Nov 7
Long-run day, so the shape is: clear Dana’s rehearsal question first, then finish the RealPlay invoice that slipped Thursday before you head out. The Motivic notes are the week’s Rock 1 thread — an hour this afternoon keeps the win condition in reach.

Due · 5
• Send RealPlay October invoice — 2 days late
• Plan Motivic beta — subtask late
• Call the dentist about the crown — 3:00 PM
• Draft Motivic chord-voicing notes
• Pick a post-show bedtime

Comms · 1 ASAP · 6 today · 2 whenever
• ASAP · Dana Whitfield — Needs the Q3 invoice approved before the 5pm billing run.
• Today · Dana Whitfield — Sent the revised invoice — see attached.
• Today · Marco Ruiz — Wants the PO number confirmed too.
• Today · Mom — Asking whether you’re coming Sunday — wants a yes or no.
• Today · Mom — Sunday? Let me know.

Reader · 12 waiting

https://alfred-six-gamma.vercel.app/today
https://alfred-six-gamma.vercel.app/comms
https://alfred-six-gamma.vercel.app/reader
```

**The Storybook baseline** (`Comms/CommsQueueView › ThreadedQueue`) pins the cases the live seed doesn't: Mom's iMessage chat split into two threads at its overnight quiet gap, and a Whenever thread whose rolled-up markers keep a single, soonest expiry chip.

![](threads-in-the-queue-image-7.png)

**The header hotkeys.** With the thread header selected by keyboard (`j`), `t` opens the thread's tier menu with its current tier checked (`o`, `i` and `x` act on the header the same way):

![](threads-in-the-queue-image-8.png)

**The write behind Change tier.** After picking Today from that menu, Comms → Examples holds exactly one correction for the whole three-message thread — the lead's, ASAP → Today:

![](threads-in-the-queue-image-9.png)

**The write behind Not replying** (fresh seed). The thread's three messages leave the queue together and land on the FYI shelf as one three-message conversation, and Examples stays empty — declining to reply records no correction:

![](threads-in-the-queue-image-10.png)

![](threads-in-the-queue-image-11.png)

**The exit animates the whole thread as one row.** Selecting the header and pressing `x` collapses the three-message thread with the queue's existing row-exit motion, rather than three rows leaving one by one:

![a three-message thread collapsing as one row on x](threads-in-the-queue-video-12.gif)
