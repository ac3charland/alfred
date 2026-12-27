---
branch: alf-377/replay-345-opus-medium-r2
---

# ALF-345: a timed-out Telegram send is never resent

*2026-12-27T06:23:43.577Z*

On 2026-11-09 the owner got two morning digests a minute apart. The production row: `attempts 1`, `last_error 'TimeoutError: The operation was aborted due to timeout'`, `claimed_at 13:00:22`, `sent_at 13:01:25`, `telegram_message_id 6`. So the 7:00 tick's `sendMessage` reached Telegram and was delivered (message 5), but no answer came back within the Worker's 10 s timeout. `sendTelegram` called that `transient`, the tick counted an attempt and released the claim, and the 7:01 tick rebuilt the digest (a second model call, hence the slightly different text) and sent it again. A send with no answer is "sent, maybe" — and the Bot API has no idempotency key — so retrying it breaks the tick's own at-most-once rule.

Now a send with no usable answer (a timeout, a dropped connection, a 504, or a 2xx whose body can't be read) is `unconfirmed`: the tick abandons that claim on the spot, records why, never resends it, and stops (a Telegram that isn't answering would leave every later send unconfirmed too). The timeout is raised to 30 s, since a timeout now costs the ping rather than duplicating it. Any other 5xx — Telegram answering that it failed — is still retried.

The harness below replays that morning with the shipped tick, store, digest builder and `claim_notifications` on a throwaway PostgreSQL; only `fetch` is local, and the digest's send is delivered to the chat but never answered. (Run against the code before this fix, the same harness shows the claim released and sent a second time at 7:01.)

```bash
node --import ./workers/scripts/ts-resolve.mjs docs/demos/ALF-345-duplicate-digest/harness.ts 2>/dev/null
```

```output
tick 07:00
  telegram: delivered #5, answered 200
  telegram: delivered #6, answer never arrives
  summary {"claimed":2,"sent":1,"failed":1,"abandoned":1,"aborted":false}
  failure morning_digest <id>: unconfirmed: TimeoutError: The operation was aborted due to timeout
  failure unconfirmed send — the rest wait for the next tick
tick 07:01
  summary {"claimed":0,"sent":0,"failed":0,"abandoned":0,"aborted":false}
tick 07:02
  summary {"claimed":0,"sent":0,"failed":0,"abandoned":0,"aborted":false}
tick 07:06
  summary {"claimed":0,"sent":0,"failed":0,"abandoned":0,"aborted":false}

notifications rows:
  morning_digest 2026-11-09       attempts=1 sent=false abandoned=true  message=- error=unconfirmed: TimeoutError: The operation was aborted due to timeout
  task_due       Call the dentist attempts=0 sent=true  abandoned=false message=5 error=-

the owner’s chat:
  #5 <b>Due 6:59 AM</b>
  #6 <b>Good morning · Monday, Nov 9</b>
```
