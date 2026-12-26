'use client';

import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { ClickableCard } from '@/components/atoms/clickable-card';
import type { ShelfConversation as Conversation, RollUpOptions } from '@/lib/comms';
import type { AnimatedRowExit } from '@/lib/hooks/use-animated-row-exit';
import type { CommAccount, CommPersonWithHandles } from '@/lib/types';

import { conversationLine, conversationWho, formatMessageTime } from './comms-format';
import {
  conversationKidsClass,
  rowAskClass,
  rowMetaClass,
  rowSenderClass,
  rowShellClass,
} from './message-row.styles';
import { RowCollapse } from './row-exit';
import { RolledUpMarkers } from './row-markers';

/**
 * A conversation of two or more messages collapsed to one row — an FYI shelf conversation, or a
 * thread in the response queue: who it is with, one line, and how many messages it holds as a
 * sentence in the meta line rather than a badge.
 *
 * Collapsing must never hide a warning, so the header carries every chip its messages do,
 * rolled up and counted.
 *
 * It holds no open state of its own. A conversation is open exactly while it, or one of its
 * messages, is the view's selected row — the same gesture that opens a message row's detail — so
 * only one is ever open and `j`/`k` need no second notion of "open". Its messages arrive as
 * `children`, so the view keeps owning how a row renders.
 *
 * A shelf header has no verbs; a queue thread's are passed in as `detail`, drawn between the
 * header and its messages while the header itself is selected, and a thread verb plays `exit` so
 * the whole thread collapses the way a row does.
 */

interface ConversationRowProperties {
  conversation: Conversation;
  /** The account it arrived on; `undefined` only if the account row has gone missing. */
  account: CommAccount | undefined;
  accountLabel: string;
  people: CommPersonWithHandles[];
  now: Date;
  /** The header itself is the selected row. */
  selected: boolean;
  /** The header or one of its messages is selected. */
  open: boolean;
  /** Select the header, or clear the selection entirely. */
  onSelect: (id: string | null) => void;
  /** An FYI shelf conversation: the dim shell. A queue thread is an obligation and is not dimmed. */
  shelved?: boolean;
  /** The collapsed line; the shelf's (the newest message, attributed) unless given. */
  line?: string | undefined;
  /** How the chips roll up; the shelf's rules unless given. */
  markerOptions?: RollUpOptions | undefined;
  /** Drawn under the header while it is selected — a queue thread's verbs. */
  detail?: React.ReactNode;
  /** The exit a thread verb plays; a shelf conversation never leaves. */
  exit?: AnimatedRowExit | undefined;
  /** The conversation's message rows, newest first. */
  children: React.ReactNode;
}

export function ConversationRow({
  conversation,
  account,
  accountLabel,
  people,
  now,
  selected,
  open,
  onSelect,
  shelved = true,
  line,
  markerOptions,
  detail,
  exit,
  children,
}: ConversationRowProperties) {
  const listId = React.useId();
  const { messages, newest } = conversation;

  const body = (
    <div data-testid="comms-conversation">
      <div className={rowShellClass(selected, shelved)}>
        <ClickableCard
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => {
            // A click toggles, like a row: the header opens the conversation and closes it again.
            onSelect(selected ? null : conversation.id);
          }}
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={rowSenderClass}>
              {conversationWho(messages, account?.kind, people)}
            </span>
            <span className={rowMetaClass}>
              · {accountLabel} · {formatMessageTime(newest.received_at, now)} ·{' '}
              {String(messages.length)} messages
            </span>
          </div>
          <p className={rowAskClass}>{line ?? conversationLine(messages, people)}</p>
          <div className="mt-1.5">
            <RolledUpMarkers
              messages={messages}
              people={people}
              now={now}
              options={markerOptions}
            />
          </div>
        </ClickableCard>
        {detail !== undefined && (
          <AnimatedHeightCollapse open={selected} testId="comms-thread-detail">
            {detail}
          </AnimatedHeightCollapse>
        )}
      </div>

      <AnimatedHeightCollapse open={open} testId="comms-conversation-messages">
        <div id={listId} className={conversationKidsClass}>
          {children}
        </div>
      </AnimatedHeightCollapse>
    </div>
  );

  return exit === undefined ? body : <RowCollapse exit={exit}>{body}</RowCollapse>;
}
