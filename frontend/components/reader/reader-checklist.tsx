import { Check } from 'lucide-react';
import * as React from 'react';

import { Spinner } from '@/components/atoms/spinner';
import { checkboxIncompleteClass } from '@/components/tasks/task-row.styles';
import { cn } from '@/lib/utils';

import { tickSlotClass } from './reader-checklist.styles';

/** The behaviour and marks the Reader's two send checklists share. */

/**
 * The ARIA checkbox pattern toggles on Space only. A `<button>` also clicks on Enter, so the
 * keydown's default is stopped there — Enter on an item does nothing.
 */
export function ignoreEnter(event: React.KeyboardEvent<HTMLButtonElement>) {
  if (event.key === 'Enter') event.preventDefault();
}

/** An unsent item's tick box, empty or ticked; dimmed while a send holds the list. */
export function TickBox({
  ticked,
  busy,
  testId,
}: {
  ticked: boolean;
  busy: boolean;
  testId: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      className={cn(
        tickSlotClass,
        'rounded border',
        ticked ? 'border-accent-teal bg-accent-teal' : checkboxIncompleteClass,
        busy && 'opacity-50',
      )}
    >
      {ticked && (
        <Check
          size={10}
          className="text-background"
          strokeWidth={3}
          data-testid={`${testId}-check`}
        />
      )}
    </span>
  );
}

/** What a send button reads while its send is in the air. */
export function SendingLabel() {
  // The spinner is decoration beside the word: hidden, so the button's name is just "Sending…".
  return (
    <>
      <span aria-hidden="true" className="inline-flex">
        <Spinner size={14} label="Sending" />
      </span>
      Sending…
    </>
  );
}

/**
 * After a send lands, focus follows it rather than dropping to the page: the pressed button has
 * folded away with the bar. The first item still to tick takes it, or the first heading row once
 * there is none. Put `rootRef` around the checklist and call `refocus` when a send lands.
 */
export function useRefocusAfterSend(): {
  rootRef: React.RefObject<HTMLDivElement | null>;
  refocus: () => void;
} {
  const rootRef = React.useRef<HTMLDivElement>(null);
  /** Set by a landed send; read by the render that follows it. */
  const pendingRef = React.useRef(false);

  // Runs after every render, and only acts on the one that follows a landed send — by then the
  // sent items are drawn and the controls re-enabled.
  React.useEffect(() => {
    if (!pendingRef.current) return;
    pendingRef.current = false;
    // Only focus that was really lost moves: dropped to the page, or left inside the folded bar.
    // Focus the owner took elsewhere mid-send stays exactly where it is.
    const active = document.activeElement;
    const lost =
      active === null ||
      active === document.body ||
      (rootRef.current?.contains(active) === true && active.closest('[inert]') !== null);
    if (!lost) return;
    const next = rootRef.current?.querySelector<HTMLElement>('[role="checkbox"]');
    (next ?? rootRef.current?.querySelector<HTMLElement>('[data-heading-row]'))?.focus();
  });

  const refocus = React.useCallback(() => {
    pendingRef.current = true;
  }, []);

  return { rootRef, refocus };
}
