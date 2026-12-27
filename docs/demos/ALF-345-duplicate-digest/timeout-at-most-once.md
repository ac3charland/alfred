---
branch: alf-377/replay-345-opus-medium-r1
---

# ALF-345: a timed-out Telegram send is never resent

*2026-12-27T06:10:12.310Z*

Production, 2026-11-09: the digest row read attempts 1, last_error 'TimeoutError: The operation was aborted due to timeout', claimed 13:00:22, sent 13:01:25, telegram_message_id 6 (the day before: 4). Telegram had delivered the first send (message 5) but answered after the Worker's 10 s abort. The tick read the timeout as transient, counted an attempt, released the claim, and the next tick composed a fresh digest (a second model call, so slightly different text) and sent it. Before this fix, the replay below printed exactly that: two digests on the phone, the second tick sent=1.

Now a send that times out, loses its connection, or gets a 2xx with no message id is 'unconfirmed': the attempt is counted and the claim is abandoned on the spot, never released. The replay runs two real notify ticks a minute apart against an in-memory notifications row, with a stub Telegram that delivers the first message and then times out.

```bash
npm run --silent notify:timeout-demo -w workers 2>/dev/null
```

```output
tick 13:00:22Z {
  claimed: 1,
  sent: 0,
  failed: 1,
  abandoned: 1,
  failures: [
    'morning_digest d1: unconfirmed: TimeoutError: The operation was aborted due to timeout'
  ]
}
tick 13:01:22Z { claimed: 0, sent: 0, failed: 0, abandoned: 0, failures: [] }
digests on the phone: 1
{
  attempts: 1,
  last_error: 'unconfirmed: TimeoutError: The operation was aborted due to timeout',
  leased_at: '2026-11-09T13:00:22.000Z',
  sent_at: undefined,
  abandoned: true
}
```
