'use client';

import * as React from 'react';

import { Button } from '@/components/atoms/button';
import { EmptyState } from '@/components/atoms/empty-state';
import {
  type ShelfConversation as Conversation,
  QUEUED_TIERS,
  groupConversations,
} from '@/lib/comms';
import { rowHotkeyAction } from '@/lib/comms/hotkeys';
import { useCommsLive } from '@/lib/hooks/use-comms-live';
import { useNow } from '@/lib/hooks/use-now';
import { useCommsPeople } from '@/lib/stores/comms-settings-store';
import {
  useCommsAccounts,
  useCommsActions,
  useCommsHealth,
  useCommsMessages,
  useCommsSync,
  useCommsVerdicts,
  useQueuedByTier,
  useShelf,
  useShelfCounts,
} from '@/lib/stores/comms-store';
import type { CommMessage } from '@/lib/types';

import { AddSenderDialog } from './add-sender-dialog';
import { accountLabel } from './comms-format';
import { CommsHeader } from './comms-header';
import { FyiShelf } from './fyi-shelf';
import { MessageRow } from './message-row';
import { ShelfConversation } from './shelf-conversation';
import { TierSection } from './tier-section';

/**
 * The Comms queue (`/comms`) — the module's default view and the one question it exists to
 * answer: what do I owe someone a reply to?
 *
 * Three counted tiers and an unbadged, collapsed shelf. Only messages that ask something are
 * queued, so zero here is the resting state the module is built to reach and not an error — and
 * an FYI shelf in the thousands sitting beneath a queue of nothing is the module working, not a
 * backlog.
 *
 * Everything above FYI is held in full, so the tiers, the badge and every row marker are derived
 * from complete data. The shelf is sixty days of FYI — thousands of rows, opened to spot-check the
 * rubric rather than to read — so the store holds it a page at a time and knows its size as a
 * count; "Show more" asks the store for the next page. Nothing here fetches directly.
 *
 * The shelf is read by conversation — an email thread, or a burst of an iMessage chat — while the
 * tiers stay one row per message.
 */

/** Shown when the queue is empty AND the shelf is too — a genuinely empty module. */
const EMPTY_DESCRIPTION =
  'Messages that ask something of you will queue here. Everything else lands on the FYI shelf.';

/** A conversation is open exactly when it, or one of its messages, is the selection. */
function isOpen(conversation: Conversation, selectedId: string | null): boolean {
  return (
    selectedId === conversation.id ||
    conversation.messages.some((message) => message.id === selectedId)
  );
}

/**
 * The shelf's rows as `j`/`k` walk them with `selectedId` selected: each conversation's header,
 * followed by its messages only while it is open. A conversation of one is just its message.
 */
function shelfWalk(conversations: Conversation[], selectedId: string | null): string[] {
  return conversations.flatMap((conversation) => {
    const messageIds = conversation.messages.map((message) => message.id);
    if (messageIds.length === 1) return messageIds;
    return isOpen(conversation, selectedId) ? [conversation.id, ...messageIds] : [conversation.id];
  });
}

interface CommsQueueViewProperties {
  /**
   * The instant every health state, expiry marker and timestamp is read against. Left off in
   * the app, where the view ticks its own clock; pinned by stories and tests, since a surface
   * whose whole content is "how long ago" is otherwise unassertable and unsnapshottable.
   */
  now?: Date | undefined;
}

export function CommsQueueView({ now: pinnedNow }: CommsQueueViewProperties) {
  const accounts = useCommsAccounts();
  const messages = useCommsMessages();
  const byTier = useQueuedByTier();
  const shelf = useShelf();
  const { shelfCount, readerClaimedCount } = useShelfCounts();
  const { loaded, lastClassifiedAt, lastReadAt, lastReconcileAttemptAt } = useCommsSync();
  const { showMoreShelf } = useCommsActions();
  const verdicts = useCommsVerdicts();
  const health = useCommsHealth();
  const people = useCommsPeople();

  // A ticking clock, because every health state and every expiry marker is a comparison against
  // now. Stories and tests pin it so a surface whose whole content is "how long ago" can be
  // asserted and snapshotted at all.
  const ticking = useNow();
  const now = pinnedNow ?? ticking;
  // Live/not-live is its own 1s re-check rather than a comparison against `now`: `now` is
  // coalesced to a 30s bucket for display, which is too coarse for a boundary a viewer watches
  // cross — see `useCommsLive`.
  const live = useCommsLive(loaded, lastReadAt);

  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [addingSenderFor, setAddingSenderFor] = React.useState<CommMessage | undefined>();
  const [shelfOpen, setShelfOpen] = React.useState(false);

  const conversations = React.useMemo(() => groupConversations(shelf, accounts), [shelf, accounts]);

  // The order `j`/`k` walk: the queue as drawn, then the shelf if it has been opened. Built from
  // the same lists the sections render, so navigation can never disagree with the page. A function
  // of the selection, since which conversation is open follows from it.
  const walkOrder = React.useCallback(
    (selected: string | null) => {
      const queued = QUEUED_TIERS.flatMap((tier) => byTier[tier].map((message) => message.id));
      return shelfOpen ? [...queued, ...shelfWalk(conversations, selected)] : queued;
    },
    [byTier, conversations, shelfOpen],
  );

  // Navigation and Escape live here rather than on a row, because they have to work when
  // nothing is selected at all — `j` on a fresh page selects the first row. The verbs are the
  // selected ROW's, so exactly one row-level listener is ever attached.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = rowHotkeyAction(event);
      if (action === undefined) return;

      if (action === 'deselect') {
        setSelectedId(null);
        return;
      }
      if (action !== 'next' && action !== 'previous') return;

      event.preventDefault();
      setSelectedId((current) => {
        const orderedIds = walkOrder(current);
        if (orderedIds.length === 0) return current;
        const index = current === null ? -1 : orderedIds.indexOf(current);
        const step = action === 'next' ? 1 : -1;
        // A first press lands on the top row whichever direction it was; after that the ends
        // hold rather than wrap, so a held key can't cycle the queue forever.
        if (index === -1) return orderedIds[0] ?? null;
        const next = Math.min(Math.max(index + step, 0), orderedIds.length - 1);
        return orderedIds[next] ?? current;
      });
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [walkOrder]);

  const renderRow = (message: CommMessage, shelved: boolean, onPromote?: () => void) => {
    const { account, label } = accountLabel(accounts, message.account_id);
    return (
      <MessageRow
        key={message.id}
        message={message}
        account={account}
        accountLabel={label}
        people={people}
        verdict={message.verdict_id === null ? undefined : verdicts[message.verdict_id]}
        now={now}
        selected={selectedId === message.id}
        onSelect={setSelectedId}
        onAddSender={setAddingSenderFor}
        shelved={shelved}
        onPromote={onPromote}
      />
    );
  };

  // Promoting a message out of an open conversation takes the selection to the queue with it,
  // which would shut the conversation under the owner — so the selection moves back to the header.
  // Only when the rest is still a conversation of that name: it isn't once it is down to one
  // message, has lost its oldest, or an iMessage chat has split where the promoted message was.
  const holdOpen = (conversation: Conversation, messageId: string) => () => {
    const rest = conversation.messages.filter((message) => message.id !== messageId);
    const survives = groupConversations(rest, accounts).some(
      ({ id, messages: kept }) => id === conversation.id && kept.length > 1,
    );
    if (!survives) return;
    setSelectedId((current) => (current === messageId ? conversation.id : current));
  };

  const renderConversation = (conversation: Conversation) => {
    if (conversation.messages.length === 1) return renderRow(conversation.newest, true);
    const { account, label } = accountLabel(accounts, conversation.newest.account_id);
    return (
      <ShelfConversation
        key={conversation.id}
        conversation={conversation}
        account={account}
        accountLabel={label}
        people={people}
        now={now}
        open={isOpen(conversation, selectedId)}
        selected={selectedId === conversation.id}
        onSelect={setSelectedId}
      >
        {conversation.messages.map((message) =>
          renderRow(message, true, holdOpen(conversation, message.id)),
        )}
      </ShelfConversation>
    );
  };

  // A live row can land on the shelf between re-reads, so never claim fewer than are drawn.
  const shelfTotal = Math.max(shelfCount, shelf.length);
  const queueEmpty = shelfTotal === 0 && QUEUED_TIERS.every((tier) => byTier[tier].length === 0);

  return (
    <div className="flex flex-1 flex-col gap-6">
      <CommsHeader
        accounts={accounts}
        messages={messages}
        health={health}
        now={now}
        lastClassifiedAt={lastClassifiedAt}
        notLiveSince={live ? undefined : (lastReadAt ?? undefined)}
        loaded={loaded}
        reconcileStartedAt={lastReconcileAttemptAt}
      />

      {/* A queue that was never read is not an empty one: nothing is drawn until a read lands. */}
      {loaded ? (
        queueEmpty ? (
          <EmptyState title="Nothing to answer." description={EMPTY_DESCRIPTION} />
        ) : (
          <div className="flex flex-col gap-4">
            {QUEUED_TIERS.map((tier) => (
              <TierSection
                key={tier}
                tier={tier}
                count={byTier[tier].length}
                // Only Today says anything when it is empty: that is the sentence the
                // module is built to be able to show.
                emptyLabel={tier === 'today' ? 'Nothing to answer today.' : undefined}
              >
                {byTier[tier].map((message) => renderRow(message, false))}
              </TierSection>
            ))}

            <FyiShelf
              count={shelfTotal}
              claimedCount={readerClaimedCount}
              onOpenChange={setShelfOpen}
            >
              {conversations.map((conversation) => renderConversation(conversation))}
              {shelfTotal > shelf.length && (
                <Button variant="ghost" size="sm" className="self-start" onClick={showMoreShelf}>
                  Show more ({String(shelfTotal - shelf.length)} older)
                </Button>
              )}
            </FyiShelf>
          </div>
        )
      ) : null}

      <AddSenderDialog
        message={addingSenderFor}
        onOpenChange={(open) => {
          if (!open) setAddingSenderFor(undefined);
        }}
      />
    </div>
  );
}
