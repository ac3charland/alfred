---
branch: claude/clever-cannon-gvb6cx
---

# ALF-366: Telegram alerts for unanswered messages

*2026-12-24T15:15:45.230Z*

Two new Telegram alerts on the existing one-minute notify tick. **ASAP follow-up:** an ASAP message still in the Comms queue an hour after alfred judged it gets one follow-up per thread. **Evening round-up:** at `TODAY_ALERT_TIME` (20:10 Chicago) the Today threads that reached the end of the day unanswered arrive as one message; older ones are only a count, and never cause a message by themselves.

The harness runs the shipped tick for every minute shown, against the real `claim_notifications` and `today_alert_queue` on a throwaway PostgreSQL. Telegram is a stand-in that prints exactly what it was sent.

```bash
node --import ./workers/scripts/ts-resolve.mjs docs/demos/ALF-366-unanswered-alerts/harness.ts 2>/dev/null
```

```output
Dana asks at 09:00 and again at 09:20. Lee asks at 09:05 and is answered at 09:30.

── Jan 15, every minute 09:00–09:04
09:00  <b>ASAP</b> · Dana · iMessage
       Can you pick up the kids at 4?
       <a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>

── Jan 15, every minute 09:05–09:19
09:05  <b>ASAP</b> · Lee · Gmail
       Is the 11:00 call still on?
       <a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>

── Jan 15, every minute 09:20–09:29
09:20  <b>ASAP</b> · Dana · iMessage
       Needs to know now.
       <a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>

── Jan 15, every minute 09:30–12:00
10:00  <b>ASAP, unanswered for an hour</b> · Dana · iMessage
       Can you pick up the kids at 4?
       <a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>

Sam is answered; Mom’s message is from yesterday; Ana writes at 20:30.

── Jan 15, every minute 20:00–20:29
20:10  <b>Due today, unanswered · 2</b>
       • Priya · Gmail — Needs the signed form today.
       • Chad · Gmail — Wants your read on the release notes.
       +1 older still waiting
       <a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>

── Jan 15, every minute 20:30–21:30
       (nothing)

The next evening: Chad and Priya still wait.

── Jan 16, every minute 20:00–21:30
20:10  <b>Due today, unanswered · 1</b>
       • Ana · iMessage — Asks what time tomorrow works.
       +3 older still waiting
       <a href="https://alfred-six-gamma.vercel.app/comms">Open comms</a>

The evening after: nothing new, only the backlog.

── Jan 17, every minute 20:00–21:30
       (nothing)
```

What to check: Dana gets one follow-up at 10:00, and the 09:20 message in the same thread adds none at 10:20. Lee, answered at 09:30, gets none. The first round-up lists Chad and Priya but not Sam (answered), counts Mom (yesterday's), and leaves Ana (20:30, after the cutoff) for the next evening. On the third evening only the backlog is left, so nothing is sent.
