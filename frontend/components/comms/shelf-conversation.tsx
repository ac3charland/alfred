'use client';

import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { ClickableCard } from '@/components/atoms/clickable-card';
import type { ShelfConversation as Conversation } from '@/lib/comms';
import type { CommAccount, CommPersonWithHandles } from '@/lib/types';

import { describeConversation, formatMessageTime } from './comms-format';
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
 * Two or more shelved messages of one conversation, as one row: who is in it, its newest line and
 * every warning any of its messages carries. Opened, it shows the messages themselves as ordinary
 * shelf rows, so each keeps its own detail and tier picker.
 *
 * It holds no open state of its own: the view's one selection decides, and the message rows are
 * the view's too, handed in as children. It has no verbs — those belong to messages.
 */

interface ShelfConversationProperties {
  conversation: Conversation;
  /** The account it arrived on; `undefined` only if the account row has gone missing. */
  account: CommAccount | undefined;
  accountLabel: string;
  people: CommPersonWithHandles[];
  now: Date;
  /** Whether this header itself is the selected row, rather than one of its messages. */
  selected: boolean;
  open: boolean;
  /** Select this conversation, or clear the selection entirely. */
  onSelect: (id: string | null) => void;
  /** The message rows, newest first. */
  children: React.ReactNode;
}

export function ShelfConversation({
  conversation,
  account,
  accountLabel,
  people,
  now,
  selected,
  open,
  onSelect,
  children,
}: ShelfConversationProperties) {
  const listId = React.useId();
  // Mounted on the first opening and kept after, so closing has something to collapse.
  const [everOpened, setEverOpened] = React.useState(open);
  if (open && !everOpened) setEverOpened(true);

  const { id, messages, newest } = conversation;
  const { who, line } = describeConversation(messages, account, people);

  return (
    <div data-testid="comms-conversation">
      <div className={rowShellClass(selected, true)}>
        <ClickableCard
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            onSelect(open ? null : id);
          }}
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={rowSenderClass}>{who}</span>
            <span className={rowMetaClass}>
              · {accountLabel} · {formatMessageTime(newest.received_at, now)} ·{' '}
              {messages.length.toLocaleString('en-US')} messages
            </span>
          </div>
          <p className={selected ? rowAskSelectedClass : rowAskClass}>{line}</p>
          <div className="mt-1.5">
            <ConversationMarkers messages={messages} people={people} now={now} />
          </div>
        </ClickableCard>
      </div>

      <AnimatedHeightCollapse open={open} testId="comms-conversation-collapse">
        <div id={listId} className={conversationKidsClass}>
          {everOpened && children}
        </div>
      </AnimatedHeightCollapse>
    </div>
  );
}
