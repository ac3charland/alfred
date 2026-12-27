'use client';

import { Check, Inbox } from 'lucide-react';
import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { Button } from '@/components/atoms/button';
import { Spinner } from '@/components/atoms/spinner';
import type { DocActionItem } from '@/lib/reader/docs';
import { useDocSendInFlight, useReaderDocsActions } from '@/lib/stores/reader-docs-store';
import { SECTION_HEADING_CLASS } from '@/lib/ui/section-heading-class';
import { cn } from '@/lib/utils';

import {
  barClass,
  clearClass,
  counterClass,
  headingRowClass,
  ignoreEnter,
  listClass,
  rowClass,
  statusClass,
  tickBoxClass,
  tickRowClass,
  tickSlotClass,
} from './reader-checklist.styles';
import { toggled, useTickBar } from './use-tick-bar';

const NONE: ReadonlySet<string> = new Set();

/** An item's two lines: what to do, over the note that lets it stand on its own. */
function ItemText({ item }: { item: DocActionItem }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block font-medium">{item.title}</span>
      {item.notes !== '' && <span className="block text-muted-foreground">{item.notes}</span>}
    </span>
  );
}

/**
 * The follow-ups a spike's findings recommend, as a checklist whose ticked rows become Inbox items.
 * It keeps the wiki picks' rules: Select all, a sent row that can't be ticked, and ticks kept when
 * a send fails so the retry is one press. Its check wears the Tasks amber, for where the items went.
 */
export function DocActionItems({
  docId,
  items,
  sent,
}: {
  docId: string;
  items: readonly DocActionItem[];
  /** The titles already sent to the Inbox. */
  sent: readonly string[];
}) {
  const { sendActionItems } = useReaderDocsActions();
  const busy = useDocSendInFlight(docId);
  const [selected, setSelected] = React.useState(NONE);
  const rootRef = React.useRef<HTMLElement>(null);

  // The title is what the database marks sent, so a list that repeats one has one row for it.
  const rows = items.filter(
    (item, index) => items.findIndex(({ title }) => title === item.title) === index,
  );
  const unsent = rows.map(({ title }) => title).filter((title) => !sent.includes(title));
  const ticked = unsent.filter((title) => selected.has(title));
  const count = ticked.length;
  const allTicked = count === unsent.length;
  const { shownCount, refocus } = useTickBar(rootRef, count);

  const send = async () => {
    if (busy || count === 0) return;
    try {
      await sendActionItems(docId, ticked);
      setSelected(NONE);
      refocus();
    } catch {
      // The store has toasted; the ticks stay, so the retry is one press.
    }
  };

  return (
    <section ref={rootRef} className="mt-3 border-t border-border/60 pt-3">
      <div className={headingRowClass} data-heading-row="" tabIndex={-1}>
        <h4 className={SECTION_HEADING_CLASS}>Action items</h4>
        {unsent.length === 0 ? (
          <span className={statusClass}>
            <Check size={12} aria-hidden="true" className="text-accent-amber" />
            All sent
          </span>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setSelected(allTicked ? NONE : new Set(unsent));
            }}
          >
            {allTicked ? 'Deselect all' : 'Select all'}
          </Button>
        )}
      </div>

      <ul className={listClass}>
        {rows.map((item) => {
          if (sent.includes(item.title)) {
            return (
              <li key={item.title} className={rowClass}>
                <span aria-hidden="true" className={tickSlotClass}>
                  <Check size={14} className="text-accent-amber" />
                </span>
                <ItemText item={item} />
                <span className={cn(statusClass, 'mt-px')}>Sent</span>
              </li>
            );
          }
          const isTicked = selected.has(item.title);
          return (
            <li key={item.title}>
              <Button
                variant="ghost"
                role="checkbox"
                aria-checked={isTicked}
                disabled={busy}
                className={tickRowClass}
                onKeyDown={ignoreEnter}
                onClick={() => {
                  setSelected((current) => toggled(current, item.title));
                }}
              >
                <span aria-hidden="true" className={tickBoxClass(isTicked, busy)}>
                  {isTicked && <Check size={10} className="text-background" strokeWidth={3} />}
                </span>
                <ItemText item={item} />
              </Button>
            </li>
          );
        })}
      </ul>

      <AnimatedHeightCollapse open={count > 0} testId="doc-action-items-selection">
        <div role="group" aria-label="Selected action items" className={barClass}>
          <span className={counterClass}>{shownCount} selected</span>
          <Button
            variant="accent"
            size="sm"
            className="gap-1.5"
            disabled={busy}
            onClick={() => {
              void send();
            }}
          >
            {busy ? (
              <>
                <span aria-hidden="true" className="inline-flex">
                  <Spinner size={14} label="Adding" />
                </span>
                Adding…
              </>
            ) : (
              <>
                <Inbox size={14} aria-hidden="true" />
                Add {shownCount} to Inbox
              </>
            )}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={clearClass}
            disabled={busy}
            onClick={() => {
              setSelected(NONE);
            }}
          >
            Clear
          </Button>
        </div>
      </AnimatedHeightCollapse>
    </section>
  );
}
