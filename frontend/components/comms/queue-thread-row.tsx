'use client';

import * as React from 'react';

import type { QueueThread } from '@/lib/comms';
import { messageDeepLink } from '@/lib/comms/deep-link';
import { useCommsActions } from '@/lib/stores/comms-store';
import type { CommAccount, CommPersonWithHandles, CommTier } from '@/lib/types';

import { threadLine } from './comms-format';
import { ConversationRow } from './conversation-row';
import { detailClass } from './message-row.styles';
import { useRowExit } from './row-exit';
import { type RowVerbHandlers, RowVerbs } from './row-verbs';
import { useVerbHotkeys } from './use-verb-hotkeys';

/**
 * A queue thread of two or more messages: one row, one obligation. The thread — not each
 * message — is what is prioritised, so its row sits in the thread's tier, leads with the ask of
 * the message that put it there, and its verbs act on every message drawn in it.
 *
 * Selected, the header shows four verbs (Open in Mail, Make an Inbox item, Not replying, Change
 * tier) and answers their hotkeys; each acts on exactly the ids drawn here, so a message that
 * lands after the render is never cleared unseen. Open a message inside to act on it alone.
 */

interface QueueThreadRowProperties {
  thread: QueueThread;
  /** The account it arrived on; `undefined` only if the account row has gone missing. */
  account: CommAccount | undefined;
  accountLabel: string;
  people: CommPersonWithHandles[];
  now: Date;
  /** The header itself is the selected row. */
  selected: boolean;
  /** The header or one of its messages is selected. */
  open: boolean;
  onSelect: (id: string | null) => void;
  /** The thread's message rows, newest first. */
  children: React.ReactNode;
}

/** Nothing to do: the per-message verbs a thread header doesn't offer. */
function noop(): void {
  // Re-running the classifier and adding a sender are about one message; the header hides both.
}

export function QueueThreadRow({
  thread,
  account,
  accountLabel,
  people,
  now,
  selected,
  open,
  onSelect,
  children,
}: QueueThreadRowProperties) {
  const actions = useCommsActions();
  const [tierMenuOpen, setTierMenuOpen] = React.useState(false);
  const linkRef = React.useRef<HTMLAnchorElement>(null);
  const { exit, runExit } = useRowExit();

  const { lead, tier } = thread;
  const leadId = lead.id;
  const ids = React.useMemo(() => thread.messages.map((message) => message.id), [thread.messages]);

  const handlers: RowVerbHandlers = React.useMemo(
    () => ({
      makeInboxItem: () => {
        runExit(() => actions.makeThreadInboxItem(ids, leadId));
      },
      notReplying: () => {
        runExit(() => actions.clearThread(ids, leadId));
      },
      changeTier: (chosen: CommTier) => {
        // Re-picking the thread's own tier is not a correction, so it is not a write either.
        if (chosen === tier) return;
        runExit(() => actions.changeThreadTier(ids, leadId, chosen));
      },
      reclassify: noop,
      addSender: noop,
    }),
    [actions, ids, leadId, runExit, tier],
  );

  const openTierMenu = React.useCallback(() => {
    setTierMenuOpen(true);
  }, []);
  useVerbHotkeys(selected, false, {
    linkRef,
    makeInboxItem: handlers.makeInboxItem,
    notReplying: handlers.notReplying,
    openTierMenu,
  });

  return (
    <ConversationRow
      conversation={thread}
      account={account}
      accountLabel={accountLabel}
      people={people}
      now={now}
      selected={selected}
      open={open}
      onSelect={onSelect}
      shelved={false}
      line={threadLine(thread, people)}
      markerOptions={{ shelved: false, keepSoonestExpiry: true }}
      exit={exit}
      detail={
        <div className={detailClass} data-testid="comms-thread-verbs">
          <RowVerbs
            link={messageDeepLink(lead, account)}
            linkRef={linkRef}
            currentTier={tier}
            handlers={handlers}
            tierMenuOpen={tierMenuOpen}
            onTierMenuOpenChange={setTierMenuOpen}
            thread
          />
        </div>
      }
    >
      {children}
    </ConversationRow>
  );
}
