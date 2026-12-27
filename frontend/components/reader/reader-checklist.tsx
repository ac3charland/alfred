import { Check } from 'lucide-react';
import * as React from 'react';

import { checkboxIncompleteClass, checkboxSizeClass } from '@/components/tasks/task-row.styles';
import { cn } from '@/lib/utils';

/**
 * What the reading list's checklists share — the wiki picks and Further reading: the heading row,
 * the tick rows and their box, the selection bar, and where focus goes once a send lands.
 */

/**
 * The heading row, only while the section's controls render: 32px, the Select all button's
 * height, so the heading doesn't jump when the button swaps for "All sent".
 */
export const headingRowClass =
  'flex min-h-8 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-sm ' +
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
  'focus-visible:ring-offset-2 focus-visible:ring-offset-background';
export const listClass = 'mt-1 flex flex-col gap-0.5';
/** One bullet's row: the tick slot beside the bullet's own `text-sm` text. */
export const rowClass = 'flex items-start gap-2.5 rounded-md px-1.5 py-1 text-sm text-foreground';
/**
 * The Button atom's centred, single-line chrome reset into a full-width, wrapping row — the whole
 * row is the hit target, so it works on a phone. A disabled row keeps its text at full strength;
 * only its tick box dims, the atoms' 50%.
 */
export const tickRowClass = cn(
  rowClass,
  'h-auto w-full justify-start whitespace-normal text-left font-normal',
  'disabled:opacity-100',
);
export const tickSlotClass = cn(
  checkboxSizeClass,
  'mt-0.5 flex shrink-0 items-center justify-center',
);
export const statusClass = 'inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground';
export const barClass = cn(
  'mt-2 flex flex-wrap items-center gap-2 border-t border-border/60 px-1.5 pt-1.5',
);
/**
 * The counter's and Clear's spacing, even about Send to wiki: with the bar's `gap-2`, the
 * counter's `mr-2` and Clear's own `px-2` (narrowing the sm size's `px-3`) put each 16px from the
 * button. Clear's padding would otherwise add to the gap on its side only.
 */
export const counterClass = 'mr-2 text-sm font-semibold text-accent-teal';
export const clearClass = 'px-2';

/**
 * The ARIA checkbox pattern toggles on Space only. A `<button>` also clicks on Enter, so the
 * keydown's default is stopped there — Enter on a bullet does nothing.
 */
export function ignoreEnter(event: React.KeyboardEvent<HTMLButtonElement>) {
  if (event.key === 'Enter') event.preventDefault();
}

export interface TickBoxProperties {
  ticked: boolean;
  busy: boolean;
  testId: string;
  checkTestId: string;
}

/** A row's tick box: decoration, since the row itself is the checkbox. */
export function TickBox({ ticked, busy, testId, checkTestId }: TickBoxProperties) {
  return (
    <span
      aria-hidden="true"
      data-testid={testId}
      className={cn(
        checkboxSizeClass,
        'mt-0.5 flex shrink-0 items-center justify-center rounded border',
        ticked ? 'border-accent-teal bg-accent-teal' : checkboxIncompleteClass,
        busy && 'opacity-50',
      )}
    >
      {ticked && (
        <Check size={10} className="text-background" strokeWidth={3} data-testid={checkTestId} />
      )}
    </span>
  );
}

/**
 * After a send lands, focus follows it rather than dropping to the page: the pressed button has
 * folded away with the bar. The first row still to tick takes it, or the first heading row marked
 * `data-heading-row` once there is none. Returns the function a landed send calls.
 */
export function useRefocusAfterSend(rootRef: React.RefObject<HTMLElement | null>): () => void {
  const refocusRef = React.useRef(false);

  // Runs after every render, and only acts on the one that follows a landed send — by then the
  // sent rows are drawn and the controls re-enabled.
  React.useEffect(() => {
    if (!refocusRef.current) return;
    refocusRef.current = false;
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

  return React.useCallback(() => {
    refocusRef.current = true;
  }, []);
}
