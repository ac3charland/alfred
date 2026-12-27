---
branch: alf-382/replay-345-sonnet-medium-r1
---

# ALF-345: one briefing when Telegram's answer is lost

*2026-12-27T19:28:08.093Z*

Production, 2026-11-09: two briefings, one row (attempts 1, last_error TimeoutError, sent_at 65 s after claimed_at, telegram_message_id 6 where the day before was 4). The first send was posted as message 5, its answer timed out, and the tick counted it as unsent and sent again. Below: the real claim_notifications on a throwaway PostgreSQL, with a Telegram that posts the message and then times out. Before the fix this printed two briefings (07:00 and 07:01) and the production row's shape; after it:

```bash
NODE_NO_WARNINGS=1 node --import ./workers/scripts/ts-resolve.mjs docs/demos/ALF-345-double-briefing/harness.ts
```

```output
tick 07:00 {"claimed":1,"sent":0,"failed":1,"abandoned":1,"aborted":false}
  morning_digest <id>: delivery unknown, not resending — TimeoutError: The operation was aborted due to timeout
tick 07:01 {"claimed":0,"sent":0,"failed":0,"abandoned":0,"aborted":false}
tick 07:06 {"claimed":0,"sent":0,"failed":0,"abandoned":0,"aborted":false}

briefings in the chat: 1 (posted at 07:00)
{"fire_key":"2031-01-15","attempts":1,"last_error":"delivery unknown: TimeoutError: The operation was aborted due to timeout","sent":false,"abandoned":true}
```

Trade-off: Telegram offers no idempotency key, so a send with no answer can't be both never lost and never doubled. It is now never resent; a ping that truly did not arrive is missed, and its row says 'delivery unknown'.
