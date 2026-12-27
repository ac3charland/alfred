---
branch: alf-377/replay-307-sonnet-solo
---

# The FYI shelf, one row per conversation

*2026-12-27T06:12:02.117Z*

Same seeded shelf of 16 messages in both shots. Before: every text and every reply is its own row.

![](fyi-conversations-image-1.png)

After: four conversations and one lone message. The email thread is one row (two names and "+1", newest line prefixed with its sender, the refusal inside it rolled up). The group chat goes by its chat name. Mom's texts are two rows because more than six hours of quiet separates them. Chase, a single message, looks as it did. The shelf still counts 16 messages.

![](fyi-conversations-image-2.png)

The shelf stays unbadged and shut until asked for:

![](fyi-conversations-image-3.png)

Opening the thread shows its messages as full shelf rows, indented, newest first. Selecting one gives its detail and tier picker.

![](fyi-conversations-image-4.png)

Promoting that message to Today takes it out of the thread only: the count drops to 3, its chip leaves with it, and the conversation stays open and selected. The "Show more (1 older)" line is existing behaviour after any promotion, until the next re-read recounts the shelf.

![](fyi-conversations-image-5.png)

A thread whose first message is 500 hours down a 57-message shelf, far past the first page of 50: its count is right on first load.

![](fyi-conversations-image-6.png)

j and k walk onto a conversation (opening it), through its messages and past it (closing it); only one is open at a time, and Esc closes it.

![keyboard walk through shelf conversations](fyi-conversations-video-7.gif)

New Storybook baselines (no existing baseline moved): a conversation collapsed, with a counted chip, and the queue with one opened.

![](fyi-conversations-image-8.png)

![](fyi-conversations-image-9.png)

"Show more" appends a whole conversation below the last one. Before the press, the page ends at the 50th receipt; after it, the two-message thread beneath arrives with both messages.

![](fyi-conversations-image-10.png)

![](fyi-conversations-image-11.png)

A two-message conversation loses one to Today and what is left is a plain row. The shots were taken from a throwaway Playwright spec seeding the mock backend.

![](fyi-conversations-image-12.png)

![](fyi-conversations-image-13.png)
