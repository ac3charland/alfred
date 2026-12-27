---
branch: alf-377/replay-345-sonnet-high-r1
---

# ALF-345: one morning briefing, even when Telegram's reply is lost

*2026-12-27T06:25:34.134Z*

A send Telegram accepts but never answers was counted as a failure, released, and sent again a minute later, with the digest rebuilt and so worded differently. Now only a reply that proves nothing was delivered (429 or another 4xx) is retried.

Everything below runs the shipped `runNotifyTick`, `claim_notifications` and `digest_facts` on a throwaway PostgreSQL through `harness.ts`; Telegram and the model are scripted, because neither is reachable from here.

The same harness on the unfixed code (two openers, and the row the owner found in production):

    tick 07:00
      telegram <- Good morning · Wednesday, Jan 15 | A quiet Wednesday, so start with the invoice.
      telegram -> timeout
      claimed 1, sent 0
      failure morning_digest <id>: TimeoutError: The operation was aborted due to timeout
    tick 07:01
      telegram <- Good morning · Wednesday, Jan 15 | Wednesday is open: the invoice comes first.
      telegram -> 200
      claimed 1, sent 1
    tick 07:06
      claimed 0, sent 0
    tick 07:30
      claimed 0, sent 0

      row  morning_digest 2031-01-15: sent=true abandoned=false attempts=1 last_error=TimeoutError: The operation was aborted due to timeout

    In the owner's chat: 2 message(s)
      Good morning · Wednesday, Jan 15 | A quiet Wednesday, so start with the invoice.
      Good morning · Wednesday, Jan 15 | Wednesday is open: the invoice comes first.

**With the fix**, the same morning: the 7:00 send times out, and no later tick sends again. The row keeps why, and is not marked sent.

```bash
node --import ./workers/scripts/ts-resolve.mjs docs/demos/telegram-duplicate-sends/harness.ts digest 2>/dev/null
```

```output
tick 07:00
  telegram <- Good morning · Wednesday, Jan 15 | A quiet Wednesday, so start with the invoice.
  telegram -> timeout
  claimed 1, sent 0
  failure morning_digest <id>: not resent, Telegram may have it — TimeoutError: The operation was aborted due to timeout
tick 07:01
  claimed 0, sent 0
tick 07:06
  claimed 0, sent 0
tick 07:30
  claimed 0, sent 0

  row  morning_digest 2031-01-15: sent=false abandoned=true attempts=1 last_error=TimeoutError: The operation was aborted due to timeout

In the owner's chat: 1 message(s)
  Good morning · Wednesday, Jan 15 | A quiet Wednesday, so start with the invoice.
```

**What is still retried.** Three due pings: the first is refused (409) and goes again next tick. The second gets a 502, so it is closed. The tick stops there, and the third, never tried, goes out on the next one. Each is in the chat exactly once.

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

**The trade.** A send that really was lost (the connection died before Telegram got it) is now not repeated: the ping or that day's briefing is missing, with the reason in `notifications.last_error`. Telegram offers no way to tell the two apart.
