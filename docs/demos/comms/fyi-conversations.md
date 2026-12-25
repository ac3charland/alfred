---
branch: alf-377/replay-307-sonnet-high
---

# The FYI shelf reads by conversation

*2026-12-24T23:47:27.100Z*

The shelf showed one row per message. It now shows one per conversation: an email thread, or an iMessage chat split wherever it went quiet for more than 6 hours. All screenshots are the running app on the mock backend, on seeded data.

**Before** (this branch's base, same seed): 12 messages, 12 rows.

![](fyi-conversations-image-1.png)

**After:** the same 12 messages in 5 rows. Each conversation says who is in it (a named group chat by its name), account, newest time and message count as plain meta text, then the newest line, prefixed with the sender when several people wrote. Chips roll up from the messages inside, counted when more than one carries it ("Attachment · not read · 2"). Mom's chat is two conversations, split by the overnight gap. Chase is a single message and looks as rows always did. The shelf's own summary still counts messages.

![](fyi-conversations-image-2.png)

**Opened** by selecting it: full shelf rows, indented under a rule, newest first.

![](fyi-conversations-image-3.png)

**j / k** walk from the header into the messages. Two presses of j from the header select Ana's message, with the usual detail and tier picker.

![](fyi-conversations-image-4.png)

**Promoting** that message (t, then Today) removes just that one: the conversation drops to 3 messages, stays open, loses the Refused chip, and the message is in Today. The "Show more (1 older)" under the shelf is existing behaviour: the server's shelf count is stale until the next re-read.

![](fyi-conversations-image-5.png)

**Esc** deselects, which closes the conversation.

![](fyi-conversations-image-6.png)

A conversation that drops to **one message** renders as a plain row (Mom, 'gutters are done').

![](fyi-conversations-image-7.png)

**Page edge:** 62 messages, where a thread's first message sits below 60 others. The first page of 50 also brings the rest of that thread, so its count is right on first load.

![](fyi-conversations-image-8.png)

![](fyi-conversations-image-9.png)

**Show more** then reaches the end of the shelf (the last receipts, and no button left).

![](fyi-conversations-image-10.png)

**Snapshots:** no existing Storybook baseline moved. Three are new: the conversation collapsed, the same opened, and the whole queue with the shelf open. The last one also shows the uncounted Priority person chip.

![](fyi-conversations-image-11.png)

**To reproduce:** the flows above are driven on the same mock backend by the two shelf tests in `frontend/e2e/comms-queue.spec.ts` (`npm run test:e2e -w frontend -- comms-queue`). The screenshots came from a throwaway Playwright spec, not committed, over a larger seed of the same shape.
