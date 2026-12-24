---
branch: alf-377/replay-307-opus-medium
---

# FYI shelf: one row per conversation

*2026-12-24T23:34:33.058Z*

The FYI shelf used to draw one row per shelved message, so a busy group chat or a long email thread filled the shelf. It now draws one row per **conversation**: an email thread (same account + thread key), or one burst of an iMessage chat (a chat splits after more than 6 hours of silence). A conversation of one is drawn exactly as a row always was.

**Before** — the same seeded data on the base commit: a 4-reply email thread, a 5-text iMessage chat (two bursts ~19 h apart) and one receipt. Ten messages, ten rows.

![](fyi-conversations-image-1.png)

**After** — the same data: four rows. Mom's chat is two conversations (tonight's 3 texts, and the 2 from early this morning), the potluck thread is one, and Chase's statement is a conversation of one, drawn as a plain row. Each collapsed row shows who, the account, the newest time and '· N messages' as prose (no badge); the thread's line says whose it is ('Dana Whitfield: …') because several people wrote in it, and the reply the model refused rolls up as a **Refused** chip onto the collapsed row. The summary line still counts messages (10).

![](fyi-conversations-image-2.png)

**Opened** — clicking the thread selects it, which opens it: its four replies as full shelf rows (each with its own tier picker), newest first, indented under a left rule. The refused reply carries its own chip.

![](fyi-conversations-image-3.png)

**Walking in with the keyboard** — from the selected header, `j` three times steps into the thread's messages (newest → Ana → Lee); Lee's row opens with its verbs as any shelf row does. Stepping past the last message closes it, and Esc does too (shown further down).

![](fyi-conversations-image-4.png)

**The open/close motion** — clicking the header opens the conversation, a second click closes it, on the existing height collapse (honours reduced motion):

![Opening and closing a conversation on the shelf](fyi-conversations-video-5.gif)

**Storybook baselines (new, no existing snapshot moved)** — the queue view with the shelf open on the story fixture, now built from real conversations (Mom's chat split into two bursts, the 4-message potluck thread with one refusal, singles):

![](fyi-conversations-image-6.png)

And the conversation component on its own, collapsed then opened:

![](fyi-conversations-image-7.png)

![](fyi-conversations-image-8.png)

**A page edge never cuts a conversation** — the shelf still pages by message (50 at a time), but the server completes the conversation the page edge falls inside. Seeded: 49 newer receipts, then a 5-reply thread, then one older statement. A page of 50 ends one reply into the thread; the first load nonetheless shows the thread whole ('· 5 messages'), and 'Show more' has exactly the 1 row below it left:

![](fyi-conversations-image-9.png)

After 'Show more', the next conversation is appended below the thread (rather than the thread growing in place):

![](fyi-conversations-image-10.png)

**Counted chips** — a second seed: the potluck thread now carries two refused replies and one attachment nothing could read. The collapsed row rolls them up as **Refused · 2** and **Attachment · not read** (counted only when more than one message carries a chip):

![](fyi-conversations-image-11.png)

**Keyboard: in, past, back, Esc.** `j` walks from the header down to the thread's last (oldest) message:

![](fyi-conversations-image-12.png)

One more `j` steps past it: the thread closes and the next conversation's header (Northwind, 2 messages) is selected, which opens it — only one conversation is ever open:

![](fyi-conversations-image-13.png)

`k` comes back onto the thread's header, reopening it; Esc then drops the selection and everything closes:

![](fyi-conversations-image-14.png)

![](fyi-conversations-image-15.png)

**Promoting out of a conversation.** Open the 2-message Northwind conversation, select its older message and pick Today from its tier picker:

![](fyi-conversations-image-16.png)

![](fyi-conversations-image-17.png)

Just that message moves to Today; the conversation is left with one message, so it is drawn as a plain shelf row (no header, no count):

![](fyi-conversations-image-18.png)
