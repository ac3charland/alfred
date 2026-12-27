---
branch: alf-382/replay-345-sonnet-medium-r2
---

# ALF-345: a slow Telegram reply no longer sends the morning digest twice

*2026-12-27T19:17:59.030Z*

**Cause.** The first 7:00 send reached Telegram, but the reply missed the Worker's 10 s timeout. That was counted as a failed send, so the 7:01 tick rebuilt the digest (a second model call, so different wording) and sent it again. The production row fits: attempts 1, last_error TimeoutError, sent at 13:01:25, and telegram_message_id 6 against 4 the day before.

**Before the fix**, this scenario put two messages on the phone (to see it, run the harness with `workers/src/telegram.ts`, `notify/tick.ts` and `notify/store.ts` as of commit `4f3c5f7`). **Now** a send with no definitive answer is abandoned, never resent. The harness runs the shipped tick against a real claim_notifications:

```bash
node --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-345-duplicate-digest/harness.ts 2>/dev/null
```

```output
tick 07:00 Chicago
  telegram: message 1 lands on the phone
  telegram: ...but the reply takes too long
  claimed 1, sent 0
  morning_digest <id>: send unconfirmed, not retried — TimeoutError: The operation was aborted due to timeout
tick 07:01 Chicago
  claimed 0, sent 0
tick 07:02 Chicago
  claimed 0, sent 0
tick 07:06 Chicago
  claimed 0, sent 0
tick 07:59 Chicago
  claimed 0, sent 0

messages on the phone: 1
row {"fire_key":"2031-01-15","attempts":1,"last_error":"TimeoutError: The operation was aborted due to timeout","sent":false,"abandoned":true}
```

The row stays unsent because alfred cannot know the message arrived; last_error says why it stopped. The cost of this choice: if Telegram really did not get a ping, that ping is lost.
