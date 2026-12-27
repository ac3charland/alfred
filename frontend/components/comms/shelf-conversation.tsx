'use client';

import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { ClickableCard } from '@/components/atoms/clickable-card';
import type { ShelfConversation as Conversation } from '@/lib/comms';
import { askLine } from '@/lib/comms/ask';
import type { CommPersonWithHandles } from '@/lib/types';

import { conversationWho, formatMessageTime, senderLabel, senderLabels } from './comms-format';
import {
  conversationKidsClass,
  rowAskClass,
  rowAskSelectedClass,
  rowMetaClass,
  rowSenderClass,
  rowShellClass,
} from './message-row.styles';
import { ConversationMarkers } from './row-markers';

/**
 * Two or more shelved messages of one conversation as a single row, in the same shape as a
 * message's row, that opens to show them. It offers no verbs of its own: those belong to a
 * message.
 */

interface ShelfConversationProperties {
  conversation: Conversation;
  /** Whether it arrived on an iMessage account, where a group chat is named as one. */
  isChat: boolean;
  accountLabel: string;
  people: CommPersonWithHandles[];
  now: Date;
  /** The conversation, or one of its messages, holds the selection. */
  open: boolean;
  onSelect: (id: string | null) => void;
  /** Its message rows, newest first. */
  children: React.ReactNode;
}

export function ShelfConversation({
  conversation,
  isChat,
  accountLabel,
  people,
  now,
  open,
  onSelect,
  children,
}: ShelfConversationProperties) {
  const { id, messages, newest } = conversation;
  const listId = React.useId();
  // Rows are not mounted until first opened, and then stay so the close can animate.
  const [everOpened, setEverOpened] = React.useState(open);
  if (open && !everOpened) setEverOpened(true);

  const line = askLine(newest);
  const attributed =
    senderLabels(messages, people).length > 1 ? `${senderLabel(newest, people)}: ${line}` : line;

  return (
    <div className={rowShellClass(open, true)} data-testid="comms-conversation">
      <ClickableCard
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          onSelect(open ? null : id);
        }}
      >
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className={rowSenderClass}>{conversationWho(messages, people, isChat)}</span>
          <span className={rowMetaClass}>
            · {accountLabel} · {formatMessageTime(newest.received_at, now)} ·{' '}
            {String(messages.length)} messages
          </span>
        </div>
        <p className={open ? rowAskSelectedClass : rowAskClass}>{attributed}</p>
        <div className="mt-1.5">
          <ConversationMarkers messages={messages} people={people} now={now} />
        </div>
      </ClickableCard>

      <AnimatedHeightCollapse open={open} testId="comms-conversation-collapse">
        <div id={listId} className={conversationKidsClass}>
          {everOpened && children}
        </div>
      </AnimatedHeightCollapse>
    </div>
  );
}
