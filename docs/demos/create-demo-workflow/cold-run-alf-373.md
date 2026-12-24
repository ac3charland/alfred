# The Comms queue shows one row per conversation

The ASAP, Today and Whenever queue now draws one row per thread instead of one per message. The row
sits in the thread's highest tier, its verbs act on every message drawn in it, and the tier counts,
module badge and morning digest count threads.

Spec: [ALF-373](../../specs/archive/ALF-373.html)

## Coverage

| Criterion | Shown by |
| --- | --- |
| "Two or more queued messages sharing…" · one row with "· N messages"; a lone message is unchanged | [The queue in threads](#the-queue-in-threads) |
| "A thread sits in the highest tier…" · and moves when that changes | [The queue in threads](#the-queue-in-threads), [A thread moves tier](#a-thread-moves-tier) |
| "The collapsed line is the lead's ask…" · "Name:" prefix when several senders | [The queue in threads](#the-queue-in-threads) |
| "Two queued messages in one iMessage chat…" · over 6 h apart is two rows, exactly 6 h is one | [The six-hour split](#the-six-hour-split) |
| "Tier count pills and the module badge…" · count threads | [The queue in threads](#the-queue-in-threads) |
| "Rolled-up chips appear on the header…" · including the soonest deletion | [The queue in threads](#the-queue-in-threads) |
| "Inside an opened thread, a message…" · of another tier says "· Tier" | [Opening a thread](#opening-a-thread) |
| "Selecting a header shows Open in Mail…" · four verbs, each on every drawn message, with `o` `i` `x` `t` | [Opening a thread](#opening-a-thread), [Make an Inbox item](#make-an-inbox-item), [Not replying](#not-replying), [A thread moves tier](#a-thread-moves-tier), [Keyboard](#keyboard) |
| "Selecting a message inside shows…" · its own verbs, acting on it alone | [Opening a thread](#opening-a-thread) |
| "A thread re-tier writes exactly one correction…" · and re-picking the same tier writes nothing | [A thread moves tier](#a-thread-moves-tier) |
| "A thread Inbox item creates one item…" · clears all to it; a retry makes no second item | [Make an Inbox item](#make-an-inbox-item) |
| "Not replying on a thread clears…" · every drawn message, no correction | [Not replying](#not-replying) |
| "The morning digest's counts and asks…" · count threads, with the lead's sender and ask | [The morning digest](#the-morning-digest) |
| "A second ASAP message in an already-pinged…" · thread still pings | [The second ASAP ping](#the-second-asap-ping) |
| Review focus, "A new message lands in the thread…" · between render and verb: it stays queued | [When the thread changes under a verb](#when-the-thread-changes-under-a-verb) |
| Review focus, "One of the drawn messages was drained…" · it keeps `reply`; the rest clear | [When the thread changes under a verb](#when-the-thread-changes-under-a-verb) |
| Review focus, "Thread route given ids from two threads…" · missing id or stray lead: 400/404, nothing written | [Refused thread requests](#refused-thread-requests) |
| Review focus, "Thread verb request fails…" · all roll back, one toast | [A failed verb](#a-failed-verb) |
| Review focus, "Digest runs against the old RPC shape…" · falls back to message counts | [The morning digest](#the-morning-digest) |
| Added · `j`/`k` walk thread headers, then an open thread's messages | [Keyboard](#keyboard) |
| Added · a thread verb removes the whole row with the row exit motion | [Not replying](#not-replying) |
| Added · if a reply drained the lead, the Inbox item is built from the next open message | [When the thread changes under a verb](#when-the-thread-changes-under-a-verb) |
| Added · an Inbox item on a thread with nothing still waiting answers 409 and creates nothing | [Refused thread requests](#refused-thread-requests) |

## Shot list

All app captures use one throwaway Playwright spec against the E2E mock, seeded like the
`THREADED_DAY` fixture in `comms-queue.spec.ts`, with dates anchored to today.

### The queue in threads

- Full-page still of `/comms` at rest: a three-message, two-sender email thread in ASAP (mixed tiers, newer messages lower, a chip on a non-lead message), a two-message Whenever thread near deletion, one lone message, and the counts and badge. Serves "one row", highest tier, lead's line, counts, chips.

### The six-hour split

- One still of Today with two iMessage chats: one with messages exactly 6 h apart (one row), one 6 h 1 min apart (two rows). Serves the split criterion.

### Opening a thread

- Still with the header selected (four verbs, children showing "· Today"), then a still with a child selected (its own verbs, none on the header).
- Still after "Not replying" on that child: the sibling messages remain and the count inside has dropped. Serves "acting on it alone".

### A thread moves tier

- Stills: header's Change tier menu open, then the thread in Today, followed by the stored `comm_corrections` rows and message tiers printed from the mock (one correction).
- Re-pick Today and print the same rows again (unchanged). Then add a newer ASAP message to the thread and shoot it back in ASAP. Serves re-tier, re-pick and "moves when that changes".

### Make an Inbox item

- Stills: header verbs, then the queue after with the toast, and the Inbox showing the one item.
- `exec` harness: boot the app on the mock, POST `/api/comms/threads/inbox-item` twice with the same body, print `created`, the item count and each message's `cleared_by` and `inbox_item_id` (ids replaced by labels). Serves single item and retry.

### Not replying

- GIF: click "Not replying" on the selected thread; the whole row collapses and the badge drops by one. Then print the three rows' `cleared_by` and the correction count (0). Serves Not replying and the exit motion.

### Keyboard

- Stills: `j` onto a thread header, `j` again into its first message; then `t` (menu open), and after `x` and `i` on fresh seeds.
- For `o`, capture the popup event and record the opened URL with a still of the header. Serves the hotkeys and `j`/`k`.

### When the thread changes under a verb

- Stills before and after, with `page.route` holding the thread POST while a fourth message is inserted into the mock, then released: after a reload the new message is its own row. Print all four rows' `cleared_by`. Serves the new-arrival case.
- Same hold, but mark one non-lead row `cleared_by = 'reply'` first: no error toast, and the printed rows show one `reply` and two `not_replying`. Serves the drained case.
- Same hold on Make an Inbox item, draining the lead: print the item's title (from the next open message) and the lead's `cleared_by`.

### Refused thread requests

- `exec` harness with the app on the mock: curl the thread routes with ids from two threads (400), a missing id (404), a `lead_id` not in the list (400), and inbox-item on a fully drained thread (409). After each, print status, body and the unchanged row, item and correction counts.

### A failed verb

- GIF: `page.route` delays the clear POST 2 s and answers 500; the row leaves, returns with all three messages, and one toast shows. End with a still.

### The morning digest

- `exec` `npm run digest:preview -w workers -- threaded --plain` (thread counts and one ask per thread).
- `exec` `npm run digest:preview -w workers -- unthreaded --plain` (same morning without `queue`: per-message counts, no failure).

### The second ASAP ping

- `exec` a `.mjs` in the demo folder, modelled on `docs/demos/digest-pause/claim-while-paused.mjs`: throwaway Postgres with all migrations, insert an ASAP message, `claim_notifications` and mark sent, insert a second ASAP message on the same `thread_key`, claim again. Print the claimed kinds and counts (one, then one).
