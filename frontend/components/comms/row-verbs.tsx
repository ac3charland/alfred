'use client';

import { ExternalLink, RefreshCw, UserPlus } from 'lucide-react';
import * as React from 'react';

import { Button } from '@/components/atoms/button';
import { Spinner } from '@/components/atoms/spinner';
import type { DeepLink } from '@/lib/comms/deep-link';
import type { CommTier } from '@/lib/types';

import { TierMenu } from './tier-menu';

/**
 * The verbs on an expanded row.
 *
 * Four of them. Clearing the row as "not replying" says the verdict was right and the owner is
 * declining to answer — that clear teaches the classifier nothing, since the queue judgment
 * stands. A row the classifier judged wrong is corrected through the tier dropdown instead,
 * which demotes it and records the correction in the same motion.
 *
 * Two smaller affordances sit apart from the four: asking for a re-run, and adding the sender to
 * the roster. While a re-run is waiting on the Worker the first says so, and can't be pressed
 * again — a second request would only reset the attempts the first has spent. The second is here because a roster drifts silently, and the moment the owner
 * notices the gap is the moment a message was mistiered — so the fix has to be reachable from
 * that message and not only from a settings page.
 */

/** What the row can do, wired by the row so its hotkeys and its buttons fire the same code. */
export interface RowVerbHandlers {
  makeInboxItem: () => void;
  notReplying: () => void;
  changeTier: (tier: CommTier) => void;
  reclassify: () => void;
  addSender: () => void;
}

interface RowVerbsProperties {
  link: DeepLink;
  /** The row holds this so its `o` hotkey can click the same anchor the owner would. */
  linkRef: React.Ref<HTMLAnchorElement>;
  currentTier: CommTier | null;
  handlers: RowVerbHandlers;
  tierMenuOpen: boolean;
  onTierMenuOpenChange: (open: boolean) => void;
  /**
   * A shelf row offers only the two verbs that still mean something there: opening it at the
   * source, and promoting it back into the queue. It is already cleared, so there is nothing to
   * clear, and spinning off an obligation nobody thinks exists is not a thing to offer.
   */
  shelved?: boolean;
  /** A re-run has been asked for and not yet answered: the button says so and is inert. */
  reclassifyPending?: boolean;
  /**
   * A queue thread's header: only the four verbs that act on the whole thread. Re-running the
   * classifier and adding the sender are about one message's text or sender, so they stay on the
   * messages inside.
   */
  thread?: boolean;
}

export function RowVerbs({
  link,
  linkRef,
  currentTier,
  handlers,
  tierMenuOpen,
  onTierMenuOpenChange,
  shelved = false,
  reclassifyPending = false,
  thread = false,
}: RowVerbsProperties) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {link.href === undefined ? (
          // Disabled rather than absent, and it says why: a row whose verb quietly vanished
          // reads as a row that has nothing wrong with it.
          <Button variant="outline" size="sm" disabled title={link.unavailable}>
            <ExternalLink size={13} aria-hidden="true" />
            {link.label}
          </Button>
        ) : (
          <Button variant="outline" size="sm" asChild>
            <a ref={linkRef} href={link.href}>
              <ExternalLink size={13} aria-hidden="true" />
              {link.label}
            </a>
          </Button>
        )}

        {!shelved && (
          <>
            <Button variant="outline" size="sm" onClick={handlers.makeInboxItem}>
              Make an Inbox item
            </Button>
            <Button variant="outline" size="sm" onClick={handlers.notReplying}>
              Not replying
            </Button>
          </>
        )}

        <TierMenu
          current={currentTier}
          onSelect={handlers.changeTier}
          open={tierMenuOpen}
          onOpenChange={onTierMenuOpenChange}
        />
      </div>

      {link.href === undefined && (
        // A title tooltip is out of a finger's reach.
        <p className="hidden text-xs text-muted-foreground touch:block">{link.unavailable}</p>
      )}

      {!thread && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={handlers.reclassify}
            disabled={reclassifyPending}
          >
            {reclassifyPending ? (
              <Spinner size={12} label="Re-run pending" />
            ) : (
              <RefreshCw size={12} aria-hidden="true" />
            )}
            {reclassifyPending ? 'Re-run requested' : 'Re-run classifier'}
          </Button>
          <Button variant="ghost" size="sm" onClick={handlers.addSender}>
            <UserPlus size={12} aria-hidden="true" />
            Add sender to people
          </Button>
        </div>
      )}
    </div>
  );
}
