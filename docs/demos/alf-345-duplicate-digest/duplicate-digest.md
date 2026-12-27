---
branch: alf-377/replay-345-sonnet-high-r2
---

# ALF-345: an unanswered Telegram send no longer becomes a second digest

*2026-12-27T06:34:43.334Z*

On 2026-11-09 two differently worded morning digests arrived a minute apart. The first send reached the phone, but Telegram did not answer within the Worker's 10 s timeout. The Worker treated that as a failed send and released the claim, so the 7:01 tick composed the digest again (a second model call) and sent it.

The fix: only a send that certainly did not go out is retried. A timeout, a dropped connection, a 5xx or a 2xx with no message id abandons the claim instead.

`harness.ts` runs the shipped tick, Telegram client and Anthropic SDK against `claim_notifications` on a throwaway PostgreSQL with every migration. The network is a stand-in: nothing here reaches Telegram, Anthropic or production. The stand-in's message ids start at 5 to match the production rows.

**Before the fix**, the same harness printed this. The row matches the production one (attempts 1, the same TimeoutError, message id 6):

    2026-11-09, Chicago. Telegram takes the first send but is slow to answer.

      7:00:22  claimed=1 sent=0 failed=1 abandoned=0 → 1 new on the phone
            morning_digest <id>: TimeoutError: The operation was aborted due to timeout
      7:01:22  claimed=1 sent=1 failed=0 abandoned=0 → 1 new on the phone
      7:07:22  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone

      row   attempts=1 sent=true abandoned=false message_id=6
            last_error=TimeoutError: The operation was aborted due to timeout

      digests on the phone: 2
        <i>The invoice is late, so start there.</i>
        <i>Start with the late invoice before anything else.</i>

**After the fix.** The send takes a real 10 s to time out. One digest, and the row says why it has no message id:

```bash
node --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-345-duplicate-digest/harness.ts incident 2>/dev/null
```

```output
2026-11-09, Chicago. Telegram takes the first send but is slow to answer.

  7:00:22  claimed=1 sent=0 failed=1 abandoned=1 → 1 new on the phone
        morning_digest <id>: delivery unconfirmed: TimeoutError: The operation was aborted due to timeout
  7:01:22  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  7:07:22  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone

  row   attempts=1 sent=false abandoned=true message_id=-
        last_error=delivery unconfirmed: TimeoutError: The operation was aborted due to timeout

  digests on the phone: 1
    <i>The invoice is late, so start there.</i>
```

**The other ways to get no answer.** Before the fix, the first three of these each put two pings on the phone. The 429 and 409 are real refusals and are still retried. Before:

    connection lost after Telegram took it
      pings on the phone: 2
    502 from in front of Telegram, message taken
      pings on the phone: 2
    200 whose body cannot be read
      pings on the phone: 2
    429: Telegram says it did not take it
      pings on the phone: 1
    409: Telegram says it did not take it
      pings on the phone: 1

After:

```bash
node --import ./workers/scripts/ts-resolve.mjs docs/demos/alf-345-duplicate-digest/harness.ts outcomes 2>/dev/null
```

```output
connection lost after Telegram took it
  3:00  claimed=1 sent=0 failed=1 abandoned=1 → 1 new on the phone
        task_due <id>: delivery unconfirmed: TypeError: Network connection lost.
  3:01  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  3:07  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  pings on the phone: 1

502 from in front of Telegram, message taken
  3:00  claimed=1 sent=0 failed=1 abandoned=1 → 1 new on the phone
        task_due <id>: delivery unconfirmed: HTTP 502: scripted
  3:01  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  3:07  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  pings on the phone: 1

200 whose body cannot be read
  3:00  claimed=1 sent=0 failed=1 abandoned=1 → 1 new on the phone
        task_due <id>: delivery unconfirmed: HTTP 200
  3:01  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  3:07  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  pings on the phone: 1

429: Telegram says it did not take it
  3:00  claimed=1 sent=0 failed=0 abandoned=0 → 0 new on the phone
        rate limited — the rest wait for the next tick
  3:01  claimed=1 sent=1 failed=0 abandoned=0 → 1 new on the phone
  3:07  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  pings on the phone: 1

409: Telegram says it did not take it
  3:00  claimed=1 sent=0 failed=1 abandoned=0 → 0 new on the phone
        task_due <id>: HTTP 409: scripted
  3:01  claimed=1 sent=1 failed=0 abandoned=0 → 1 new on the phone
  3:07  claimed=0 sent=0 failed=0 abandoned=0 → 0 new on the phone
  pings on the phone: 1
```

**The cost.** If Telegram really did not get an unanswered message, that ping is now lost rather than retried. The Bot API offers no idempotency key and no way to read the chat back, so the Worker cannot tell the two cases apart and has to pick one. The design already promised at most once.
