'use client';

import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { ClickableCard } from '@/components/atoms/clickable-card';
import type { QueuedTier } from '@/lib/comms';
import { askLine } from '@/lib/comms/ask';
import { messageDeepLink } from '@/lib/comms/deep-link';
import { useCommsActions } from '@/lib/stores/comms-store';
import type {
  CommAccount,
  CommMessage,
  CommPersonWithHandles,
  CommTier,
  CommVerdict,
} from '@/lib/types';

import { TIER_LABEL, formatMessageTime, senderLabel } from './comms-format';
import { MessageDetail } from './message-detail';
import {
  rowAskClass,
  rowAskSelectedClass,
  rowMetaClass,
  rowSenderClass,
  rowShellClass,
} from './message-row.styles';
import { RowCollapse, useRowExit } from './row-exit';
import { RowMarkers } from './row-markers';
import type { RowVerbHandlers } from './row-verbs';
import { useVerbHotkeys } from './use-verb-hotkeys';

/**
 * One row of the queue: who, what they want, and — once selected — the message and the verbs.
 *
 * Every row leads with the ASK rather than the subject, because the thing that makes triage
 * aversive is not knowing whether a message contains an obligation. A subject line preserves
 * that ambiguity and forces the owner to open the message to resolve it, which is precisely the
 * work the module exists to remove.
 *
 * The row owns three things the view cannot: the exit animation (a cleared row collapses before
 * its mutation commits, so the list doesn't jump), the tier menu's open state (so the `t` hotkey
 * and the button open the same menu), and — while it is the selected row — the verb hotkeys.
 * Selection itself belongs to the view, since only one row in the module may hold it.
 */

export interface MessageRowProperties {
  message: CommMessage;
  /** The account it arrived on; `undefined` only if the account row has gone missing. */
  account: CommAccount | undefined;
  accountLabel: string;
  people: CommPersonWithHandles[];
  verdict: CommVerdict | undefined;
  now: Date;
  selected: boolean;
  /** Select this row, or clear the selection entirely. */
  onSelect: (id: string | null) => void;
  /** Open the "add this sender to the roster" dialog for this message. */
  onAddSender: (message: CommMessage) => void;
  /** A shelf row is muted and offers only the verbs that still mean something there. */
  shelved?: boolean;
  /**
   * The tier of the queue thread this row is drawn inside, if any. A message in a different tier
   * from its thread says so in its meta line ("· Today"), since the header claims only the
   * thread's loudest tier.
   */
  threadTier?: QueuedTier | undefined;
}

export function MessageRow({
  message,
  account,
  accountLabel,
  people,
  verdict,
  now,
  selected,
  onSelect,
  onAddSender,
  shelved = false,
  threadTier,
}: MessageRowProperties) {
  const actions = useCommsActions();
  const [tierMenuOpen, setTierMenuOpen] = React.useState(false);
  const linkRef = React.useRef<HTMLAnchorElement>(null);
  const { exit, runExit } = useRowExit();

  const link = messageDeepLink(message, account);
  const messageId = message.id;

  const handlers: RowVerbHandlers = React.useMemo(
    () => ({
      makeInboxItem: () => {
        runExit(() => actions.makeInboxItem(messageId));
      },
      notReplying: () => {
        runExit(() => actions.clearMessage(messageId, 'not_replying'));
      },
      changeTier: (tier: CommTier) => {
        // Picking the tier the row is already in is not a correction, so it is not a write and
        // certainly not an exit animation.
        if (tier === message.tier) return;
        runExit(() => actions.changeTier(messageId, tier));
      },
      reclassify: () => {
        // No exit: asking for a re-run does not move the row, and pretending it did would show
        // a judgment that has not happened yet. The row says it is waiting instead, and the
        // sender goes with the request so the toast that ends the wait can name who it is about.
        void (async () => {
          try {
            await actions.requestReclassify(messageId, senderLabel(message, people));
          } catch {
            // The store has already rolled the row back and toasted; nothing to add here.
          }
        })();
      },
      addSender: () => {
        onAddSender(message);
      },
    }),
    [actions, message, messageId, onAddSender, people, runExit],
  );

  const openTierMenu = React.useCallback(() => {
    setTierMenuOpen(true);
  }, []);
  useVerbHotkeys(selected, shelved, {
    linkRef,
    makeInboxItem: handlers.makeInboxItem,
    notReplying: handlers.notReplying,
    openTierMenu,
  });

  // Only a message whose tier differs from its thread's names its own: the header already says
  // the thread's.
  const ownTier =
    threadTier !== undefined && message.tier !== null && message.tier !== threadTier
      ? ` · ${TIER_LABEL[message.tier]}`
      : '';

  return (
    <RowCollapse exit={exit}>
      <div className={rowShellClass(selected, shelved)} data-testid="comms-row">
        <ClickableCard
          aria-expanded={selected}
          onClick={() => {
            // A click toggles: the same gesture opens the row and closes it again. Focus
            // deliberately does NOT select — a click focuses before it clicks, so selecting
            // on focus would make every first click select and then immediately deselect.
            onSelect(selected ? null : messageId);
          }}
        >
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className={rowSenderClass}>{senderLabel(message, people)}</span>
            <span className={rowMetaClass}>
              · {accountLabel} · {formatMessageTime(message.received_at, now)}
              {ownTier}
            </span>
          </div>
          <p className={selected ? rowAskSelectedClass : rowAskClass}>{askLine(message)}</p>
          <div className="mt-1.5">
            <RowMarkers message={message} people={people} now={now} shelved={shelved} />
          </div>
        </ClickableCard>

        <AnimatedHeightCollapse open={selected} testId="comms-row-detail">
          <MessageDetail
            message={message}
            accountLabel={accountLabel}
            verdict={verdict}
            now={now}
            link={link}
            linkRef={linkRef}
            currentTier={message.tier}
            handlers={handlers}
            tierMenuOpen={tierMenuOpen}
            onTierMenuOpenChange={setTierMenuOpen}
            shelved={shelved}
          />
        </AnimatedHeightCollapse>
      </div>
    </RowCollapse>
  );
}
