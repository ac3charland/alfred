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
import { MessageRow, type MessageRowProperties } from './message-row';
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
 */

/** A conversation is open exactly when it, or one of its messages, holds the selection. */
function isOpen(conversation: Conversation, selectedId: string | null): boolean {
  return (
    conversation.id === selectedId ||
    conversation.messages.some((message) => message.id === selectedId)
  );
}

/** Shown when the queue is empty AND the shelf is too — a genuinely empty module. */
const EMPTY_DESCRIPTION =
  'Messages that ask something of you will queue here. Everything else lands on the FYI shelf.';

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

  // The order `j`/`k` walk: the queue as drawn, then the shelf if it has been opened. It depends
  // on what is selected, since that is what says which conversation's messages are showing.
  const walkFrom = React.useCallback(
    (current: string | null) => {
      const queued = QUEUED_TIERS.flatMap((tier) => byTier[tier].map((message) => message.id));
      if (!shelfOpen) return queued;
      const shelfIds = conversations.flatMap((conversation) => {
        const { id, messages: held, newest } = conversation;
        if (held.length === 1) return [newest.id];
        return isOpen(conversation, current) ? [id, ...held.map((message) => message.id)] : [id];
      });
      return [...queued, ...shelfIds];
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
        const orderedIds = walkFrom(current);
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
  }, [walkFrom]);

  const renderRow = (
    message: CommMessage,
    shelved: boolean,
    inConversation?: Pick<MessageRowProperties, 'onSelect' | 'onLeaveShelf'>,
  ) => {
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
        {...inConversation}
      />
    );
  };

  const renderConversation = (conversation: Conversation) => {
    const { id, messages: held, newest } = conversation;
    if (held.length === 1) return renderRow(newest, true);
    const { account, label } = accountLabel(accounts, newest.account_id);
    return (
      <ShelfConversation
        key={id}
        conversation={conversation}
        isChat={account?.kind === 'imessage'}
        accountLabel={label}
        people={people}
        now={now}
        open={isOpen(conversation, selectedId)}
        onSelect={setSelectedId}
      >
        {held.map((message) =>
          renderRow(message, true, {
            // Closing a message hands the selection back, so the conversation stays open.
            onSelect: (next) => {
              setSelectedId(next ?? id);
            },
            // So does promoting one, while a conversation of the same name remains: not when
            // it was the oldest, nor when only one other message would be left.
            onLeaveShelf:
              held.length > 2 && message !== held.at(-1)
                ? () => {
                    setSelectedId((current) => (current === message.id ? id : current));
                  }
                : undefined,
          }),
        )}
      </ShelfConversation>
    );
  };

  // A live row can land on the shelf between re-reads, so never claim fewer than are drawn.
  const shelfTotal = Math.max(shelfCount, shelf.length);
  const queueEmpty = QUEUED_TIERS.every((tier) => byTier[tier].length === 0) && shelfTotal === 0;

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
