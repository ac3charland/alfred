'use client';

import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { ClickableCard } from '@/components/atoms/clickable-card';
import type { ShelfConversation as Conversation } from '@/lib/comms';
import type { CommAccount, CommPersonWithHandles } from '@/lib/types';

import { conversationAskLine, conversationWho, formatMessageTime } from './comms-format';
import {
  conversationKidsClass,
  rowAskClass,
  rowAskSelectedClass,
  rowMetaClass,
  rowSenderClass,
  rowShellClass,
} from './message-row.styles';
import { RolledUpMarkers } from './row-markers';

/**
 * A shelf conversation of two or more messages: one row in the shape of any other, which opens
 * onto the messages themselves. It is a way of looking at them rather than a thing to act on, so
 * it carries no verbs — those belong to the message rows inside.
 *
 * It holds no state of its own about being open: the view's one selection decides that.
 */

interface ShelfConversationProperties {
  conversation: Conversation;
  /** The account it arrived on; `undefined` only if the account row has gone missing. */
  account: CommAccount | undefined;
  accountLabel: string;
  people: CommPersonWithHandles[];
  now: Date;
  /** The conversation, or one of its messages, holds the view's selection. */
  open: boolean;
  /** The header itself holds it. */
  selected: boolean;
  /** Select this conversation, or clear the selection entirely. */
  onSelect: (id: string | null) => void;
  /** The message rows, drawn by the view like any other shelf row. */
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
  const { id, messages, newest } = conversation;
  const listId = React.useId();
  // The rows mount on first opening and then stay: a shelf of closed conversations holds none of
  // them, and closing one still has something to animate.
  const [everOpened, setEverOpened] = React.useState(open);
  if (open && !everOpened) setEverOpened(true);

  return (
    <div data-testid="comms-conversation">
      <div className={rowShellClass(selected, true)} data-testid="comms-conversation-header">
        <ClickableCard
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            onSelect(selected ? null : id);
          }}
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={rowSenderClass}>{conversationWho(messages, account, people)}</span>
            <span className={rowMetaClass}>
              · {accountLabel} · {formatMessageTime(newest.received_at, now)} ·{' '}
              {messages.length.toLocaleString('en-US')} messages
            </span>
          </div>
          <p className={selected ? rowAskSelectedClass : rowAskClass}>
            {conversationAskLine(messages, people)}
          </p>
          <div className="mt-1.5">
            <RolledUpMarkers messages={messages} people={people} now={now} />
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
