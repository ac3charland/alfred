'use client';

import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { ClickableCard } from '@/components/atoms/clickable-card';
import type { ShelfConversation as Conversation } from '@/lib/comms/conversations';
import type { CommAccount, CommPersonWithHandles } from '@/lib/types';

import { formatMessageTime } from './comms-format';
import { conversationLine, conversationWho } from './conversation-format';
import {
  conversationKidsClass,
  rowAskClass,
  rowMetaClass,
  rowSenderClass,
  rowShellClass,
} from './message-row.styles';
import { ConversationMarkers } from './row-markers';

/**
 * A conversation of two or more messages on the FYI shelf, collapsed to one row: who it is with,
 * its newest line, how many messages it holds, and every chip any of them carries. Opened, it
 * lists its messages as full shelf rows — each with its own tier picker, since the unit of the
 * module is still the message and a conversation has no verbs of its own.
 *
 * The count is prose in the meta line rather than a badge, for the reason the shelf itself is
 * unbadged: a number in a pill reads as debt, and a dozen of them down an archive would make it a
 * second queue.
 *
 * Open is not state of its own. The view opens a conversation exactly when it, or a message in
 * it, is the selected row — so only one is open at a time, and `j`/`k` open and close it as they
 * walk. The rows inside are the view's to render (`children`), so the view keeps owning how a
 * message row is built.
 */

interface ShelfConversationProperties {
  conversation: Conversation;
  /** The account it arrived on; `undefined` only if the account row has gone missing. */
  account: CommAccount | undefined;
  accountLabel: string;
  people: CommPersonWithHandles[];
  now: Date;
  /** Whether the conversation is open — it, or one of its messages, is selected. */
  open: boolean;
  /** Whether the header itself is the selected row (rather than a message inside). */
  selected: boolean;
  /** Select this conversation, or clear the selection entirely. */
  onSelect: (id: string | null) => void;
  /** Its messages' rows, newest first. */
  children: React.ReactNode;
}

export function ShelfConversation({
  conversation,
  account,
  accountLabel,
  people,
  now,
  open,
  selected,
  onSelect,
  children,
}: ShelfConversationProperties) {
  const kidsId = React.useId();
  const who = conversationWho(conversation, account, people);
  const count = `${String(conversation.messages.length)} messages`;

  return (
    <div data-testid="shelf-conversation">
      <div className={rowShellClass(selected, true)}>
        <ClickableCard
          aria-expanded={open}
          aria-controls={kidsId}
          aria-label={`${who}, ${count}`}
          onClick={() => {
            // The same toggle a row's click is: open closes it, shut opens it.
            onSelect(open ? null : conversation.id);
          }}
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={rowSenderClass}>{who}</span>
            <span className={rowMetaClass}>
              · {accountLabel} · {formatMessageTime(conversation.newest.received_at, now)} · {count}
            </span>
          </div>
          <p className={rowAskClass}>{conversationLine(conversation, people)}</p>
          <div className="mt-1.5">
            <ConversationMarkers messages={conversation.messages} people={people} now={now} />
          </div>
        </ClickableCard>
      </div>

      <AnimatedHeightCollapse open={open} testId="shelf-conversation-collapse">
        <div id={kidsId} className={conversationKidsClass}>
          {children}
        </div>
      </AnimatedHeightCollapse>
    </div>
  );
}
