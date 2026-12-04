'use client';

import * as React from 'react';

import { rowHotkeyAction } from '@/lib/comms/hotkeys';

/** What a selected row's — or thread header's — verb hotkeys fire. */
export interface VerbHotkeyTargets {
  /** The row's own deep-link anchor, clicked by `o` so it opens exactly as a click would. */
  linkRef: React.RefObject<HTMLAnchorElement | null>;
  makeInboxItem: () => void;
  notReplying: () => void;
  openTierMenu: () => void;
}

/**
 * The verb hotkeys (`o` open, `i` Inbox item, `x` not replying, `t` tier menu), live only while
 * `selected` — so exactly one listener is attached at a time however long the queue is.
 * Navigation and Escape are the view's, since they have to work when nothing is selected at all.
 * A shelf row is already cleared, so `i` and `x` mean nothing there.
 */
export function useVerbHotkeys(
  selected: boolean,
  shelved: boolean,
  targets: VerbHotkeyTargets,
): void {
  const { linkRef, makeInboxItem, notReplying, openTierMenu } = targets;
  React.useEffect(() => {
    if (!selected) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const action = rowHotkeyAction(event);
      if (action === undefined) return;
      switch (action) {
        case 'open': {
          event.preventDefault();
          linkRef.current?.click();
          break;
        }
        case 'inbox': {
          if (shelved) break;
          event.preventDefault();
          makeInboxItem();
          break;
        }
        case 'not_replying': {
          if (shelved) break;
          event.preventDefault();
          notReplying();
          break;
        }
        case 'tier': {
          event.preventDefault();
          openTierMenu();
          break;
        }
        default: {
          // `next` / `previous` / `deselect` belong to the view.
          break;
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [selected, shelved, linkRef, makeInboxItem, notReplying, openTierMenu]);
}
