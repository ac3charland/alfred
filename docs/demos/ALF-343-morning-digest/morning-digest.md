---
branch: claude/alf-343-morning-digest-mtv7oj
---

# ALF-343: the 7 AM Telegram morning digest

*2026-11-07T20:35:21.763Z*

Every morning at 7:00 Chicago the one-minute notify tick claims a single `morning_digest` for the local date and sends one Telegram message: a short model-written opener, then the Today view's due list, the ASAP/Today comms queue, and the reader's waiting count. Every count and row is built in code from `digest_facts`; the model writes only the opener.

The texts below are the exact HTML the Worker sends, built by `npm run digest:preview` from the committed fixtures (a real `generate_plan.py` output with invented content) with the opener stubbed. No live Telegram or Anthropic call is made. **Normal** — the opener frames the day; the plan lines it was given are not listed:

```bash
npm run --silent digest:preview -w workers -- normal 2>/dev/null
```

```output
<b>Good morning · Saturday, Nov 7</b>
<i>Long-run day, so the shape is: clear Dana’s rehearsal question first, then finish the RealPlay invoice that slipped Thursday before you head out. The Motivic notes are the week’s Rock 1 thread — an hour this afternoon keeps the win condition in reach.</i>

<b>Due · 5</b>
• Send RealPlay October invoice — <i>2 days late</i>
• Plan Motivic beta — <i>subtask late</i>
• Call the dentist about the crown — 3:00 PM
• Draft Motivic chord-voicing notes
• Pick a post-show bedtime

<b>Comms · 1 ASAP · 2 today · 6 whenever</b>
• ASAP · Dana — Can you confirm Thursday’s rehearsal time?
• Today · Chad — Wants your read on the 2.4 release notes.
• Today · Mom — Asks whether you’re coming Sunday.

<b>Reader · 12 waiting</b>

<a href="https://alfred-six-gamma.vercel.app/today">Today</a> · <a href="https://alfred-six-gamma.vercel.app/comms">Comms</a> · <a href="https://alfred-six-gamma.vercel.app/reader">Reader</a>
```

**Model unavailable** — any opener failure (no key, an SDK error, a refusal, an off-schema reply, a timeout) sends on the same tick with today's week-plan lines in the opener's place, so the plan never silently disappears:

```bash
npm run --silent digest:preview -w workers -- model-unavailable 2>/dev/null
```

```output
<b>Good morning · Saturday, Nov 7</b>

<b>Plan for today</b>
• Run · Long run (8)
• Rock 1 · Draft Motivic chord-voicing notes
• RealPlay · Send RealPlay October invoice

<b>Due · 5</b>
• Send RealPlay October invoice — <i>2 days late</i>
• Plan Motivic beta — <i>subtask late</i>
• Call the dentist about the crown — 3:00 PM
• Draft Motivic chord-voicing notes
• Pick a post-show bedtime

<b>Comms · 1 ASAP · 2 today · 6 whenever</b>
• ASAP · Dana — Can you confirm Thursday’s rehearsal time?
• Today · Chad — Wants your read on the 2.4 release notes.
• Today · Mom — Asks whether you’re coming Sunday.

<b>Reader · 12 waiting</b>

<a href="https://alfred-six-gamma.vercel.app/today">Today</a> · <a href="https://alfred-six-gamma.vercel.app/comms">Comms</a> · <a href="https://alfred-six-gamma.vercel.app/reader">Reader</a>
```

**No plan covers today** — no plan section, and the model is told `plan: null`:

```bash
npm run --silent digest:preview -w workers -- no-plan 2>/dev/null
```

```output
<b>Good morning · Saturday, Nov 7</b>
<i>No week plan covers today, so the list below is the whole picture: the invoice is two days late and Dana is waiting on you — those two first.</i>

<b>Due · 2</b>
• Send RealPlay October invoice — <i>2 days late</i>
• Call the dentist about the crown — 3:00 PM

<b>Comms · 1 ASAP · 0 today · 6 whenever</b>
• ASAP · Dana — Can you confirm Thursday’s rehearsal time?

<b>Reader · 12 waiting</b>

<a href="https://alfred-six-gamma.vercel.app/today">Today</a> · <a href="https://alfred-six-gamma.vercel.app/comms">Comms</a> · <a href="https://alfred-six-gamma.vercel.app/reader">Reader</a>
```

**Quiet day** — it still sends; its arrival is the signal that alfred is alive. The plain-text twin (the fallback when Telegram rejects the HTML) drops the tags and lists the URLs:

```bash
npm run --silent digest:preview -w workers -- quiet 2>/dev/null && echo '--- plain ---' && npm run --silent digest:preview -w workers -- quiet --plain 2>/dev/null
```

```output
<b>Good morning · Sunday, Nov 8</b>
<i>Nothing is due and no one is waiting on you. The plan has today as a rest day — take it.</i>

<b>Due · nothing today</b>

<b>Comms · nothing waiting on you</b>

<b>Reader · 0 waiting</b>

<a href="https://alfred-six-gamma.vercel.app/today">Today</a> · <a href="https://alfred-six-gamma.vercel.app/comms">Comms</a> · <a href="https://alfred-six-gamma.vercel.app/reader">Reader</a>
--- plain ---
Good morning · Sunday, Nov 8
Nothing is due and no one is waiting on you. The plan has today as a rest day — take it.

Due · nothing today

Comms · nothing waiting on you

Reader · 0 waiting

https://alfred-six-gamma.vercel.app/today
https://alfred-six-gamma.vercel.app/comms
https://alfred-six-gamma.vercel.app/reader
```

The tick wiring (DIGEST_TIME parsing, the digest branch, the no-model path, a failed facts read, a retry rebuilding the text, the per-kind subrequest budget) is pinned in `workers/src/notify/tick.test.ts`. The claim window, once-per-date, retry/abandon and DST behaviour run against real Postgres in the database integration suite.

The other half of the plan rule: when the newest plan covers today, its lines and theme go **into the model's input** (not the list). This is the exact JSON the opener call is handed for the Normal state — the same capped values the lists render:

```bash
npm run --silent digest:preview -w workers -- normal --opener-input 2>/dev/null
```

```output
{
  "date": "Saturday, Nov 7",
  "plan": {
    "theme": "Finish what slipped & keep the long run",
    "lines": [
      {
        "label": "Run",
        "text": "Long run (8)"
      },
      {
        "label": "Rock 1",
        "text": "Draft Motivic chord-voicing notes"
      },
      {
        "label": "RealPlay",
        "text": "Send RealPlay October invoice"
      }
    ]
  },
  "due": [
    {
      "title": "Send RealPlay October invoice",
      "label": "2 days late"
    },
    {
      "title": "Plan Motivic beta",
      "label": "subtask late"
    },
    {
      "title": "Call the dentist about the crown",
      "label": "3:00 PM"
    },
    {
      "title": "Draft Motivic chord-voicing notes",
      "label": null
    },
    {
      "title": "Pick a post-show bedtime",
      "label": null
    }
  ],
  "due_overflow": 0,
  "comms": {
    "counts": {
      "asap": 1,
      "today": 2,
      "whenever": 6
    },
    "asks": [
      {
        "tier": "asap",
        "sender": "Dana",
        "ask": "Can you confirm Thursday’s rehearsal time?"
      },
      {
        "tier": "today",
        "sender": "Chad",
        "ask": "Wants your read on the 2.4 release notes."
      },
      {
        "tier": "today",
        "sender": "Mom",
        "ask": "Asks whether you’re coming Sunday."
      }
    ]
  },
  "reader_waiting": 12
}
```

**Delivery is at most once** (all ping kinds). A send Telegram refuses is released with its attempt count and retried on the next tick. A send with no answer (a timeout, a network failure, a 5xx) may have been delivered, so it is abandoned and never resent. Claims a tick never reached, or stopped on (429, systemic), are released in one PATCH. A claim accepted but not recorded stays leased until `claim_notifications` abandons it. The Worker side, with a refused and an unanswered send among three due pings:

```bash
node --import ./workers/scripts/ts-resolve.mjs docs/demos/telegram-duplicate-sends/harness.ts outcomes 2>/dev/null
```

```output
tick 15:00
  telegram <- Due 2:58 PM | Book flights
  telegram -> 409
  telegram <- Due 2:59 PM | Call the dentist
  telegram -> 502
  claimed 3, sent 0
  failure task_due <id>: HTTP 409: Conflict
  failure task_due <id>: not resent, Telegram may have it — HTTP 502: Bad Gateway
tick 15:01
  telegram <- Due 2:58 PM | Book flights
  telegram -> 200
  telegram <- Due 3:00 PM | Email Sam
  telegram -> 200
  claimed 2, sent 2
tick 15:06
  claimed 0, sent 0

  row  Book flights: sent=true abandoned=false attempts=1 last_error=HTTP 409: Conflict
  row  Call the dentist: sent=false abandoned=true attempts=1 last_error=HTTP 502: Bad Gateway
  row  Email Sam: sent=true abandoned=false attempts=0 last_error=-

In the owner's chat: 3 message(s)
  Due 2:59 PM | Call the dentist
  Due 2:58 PM | Book flights
  Due 3:00 PM | Email Sam
```

The database side runs in `npm run test:integration -w database`: *a leased claim is never re-handed: released, it retries next tick; expired, it is abandoned*, and the 07:00-fail / 07:01-retry digest case.
