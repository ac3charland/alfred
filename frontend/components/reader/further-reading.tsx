'use client';

import { ArrowUpRight, BookOpen, Check, Send } from 'lucide-react';
import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { Button } from '@/components/atoms/button';
import { Spinner } from '@/components/atoms/spinner';
import { MODULE_ACCENT } from '@/lib/modules';
import {
  useFurtherReadingSendInFlight,
  useInstapaperConfigured,
  useReaderActions,
} from '@/lib/stores/reader-store';
import type { FurtherReadingDestination, ReaderFurtherReading } from '@/lib/types';
import { SECTION_HEADING_CLASS } from '@/lib/ui/section-heading-class';
import { cn } from '@/lib/utils';

import {
  TickBox,
  barClass,
  clearClass,
  counterClass,
  headingRowClass,
  ignoreEnter,
  listClass,
  rowClass,
  statusClass,
  tickRowClass,
  tickSlotClass,
  useRefocusAfterSend,
} from './reader-checklist';

/**
 * The linked pieces a post makes worth reading in full, as a checklist with its own selection and
 * two sends: into Instapaper's "To Reader" folder, to be summarised here, or straight to
 * Instapaper. Kept apart from the wiki picks, so ticking a link never ticks a bullet and neither
 * bar can be mistaken for the other.
 *
 * An item sent either way is out of the selection for good: one send per link. A deployment with
 * no Instapaper gets the plain list of links.
 */

const HEADING = 'Further reading';

export interface FurtherReadingProperties {
  postId: string;
  /** In the order the post links them. Never empty: a post with none has no section. */
  items: readonly ReaderFurtherReading[];
  /** The URLs already saved into "To Reader". */
  sentReader: readonly string[];
  /** The URLs already saved to Unread. */
  sentInstapaper: readonly string[];
}

function PlainList({ items }: { items: readonly ReaderFurtherReading[] }) {
  return (
    <section>
      <h3 className={SECTION_HEADING_CLASS}>{HEADING}</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-foreground">
        {items.map((item) => (
          <li key={item.url}>
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium underline underline-offset-4"
            >
              {item.title}
            </a>
            {item.note === '' ? null : (
              <span className="text-muted-foreground"> — {item.note}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A row's title and note on their two lines. */
function ItemText({ item }: { item: ReaderFurtherReading }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col break-words">
      <span className="font-medium">{item.title}</span>
      <span className="text-muted-foreground">{item.note}</span>
    </span>
  );
}

/** Beside the row, never inside it: a link can't nest in the checkbox button. */
function OpenLink({ item }: { item: ReaderFurtherReading }) {
  return (
    <Button asChild variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground">
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${item.title}`}
      >
        <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </Button>
  );
}

function Checklist({ postId, items, sentReader, sentInstapaper }: FurtherReadingProperties) {
  const { sendFurtherReading } = useReaderActions();
  const inFlight = useFurtherReadingSendInFlight(postId);
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = React.useState<FurtherReadingDestination>();
  const rootRef = React.useRef<HTMLElement>(null);
  const refocusAfterSend = useRefocusAfterSend(rootRef);

  const inReader = new Set(sentReader);
  const inInstapaper = new Set(sentInstapaper);
  const unsent = items
    .map((item) => item.url)
    .filter((url) => !inReader.has(url) && !inInstapaper.has(url));
  // Only what can still be sent counts as ticked — a link another tab sent meanwhile drops out.
  const ticked = unsent.filter((url) => selected.has(url));
  const count = ticked.length;
  const busy = sending !== undefined || inFlight;
  const allTicked = count === unsent.length;
  const selectLabel = allTicked ? 'Deselect all' : 'Select all';

  // The bar keeps its last count while it folds away.
  const [shownCount, setShownCount] = React.useState(count);
  if (count > 0 && count !== shownCount) setShownCount(count);

  const toggle = (url: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const send = async (destination: FurtherReadingDestination) => {
    if (busy || count === 0) return;
    setSending(destination);
    try {
      const { unsent: left } = await sendFurtherReading(postId, destination, ticked);
      // What didn't go stays ticked, so the retry is one press.
      setSelected(new Set(left));
      refocusAfterSend();
    } catch {
      // The store has toasted; the ticks stay.
    } finally {
      setSending(undefined);
    }
  };

  const sendButtonBody = (
    destination: FurtherReadingDestination,
    Icon: typeof Send,
    label: string,
  ) =>
    sending === destination ? (
      <>
        <span aria-hidden="true" className="inline-flex">
          <Spinner size={14} label="Sending" />
        </span>
        Sending…
      </>
    ) : (
      <>
        <Icon size={14} aria-hidden="true" />
        {label}
      </>
    );

  return (
    <section ref={rootRef}>
      <div
        className={headingRowClass}
        data-testid="further-reading-heading-row"
        data-heading-row=""
        tabIndex={-1}
      >
        <h3 className={SECTION_HEADING_CLASS}>{HEADING}</h3>
        {unsent.length === 0 ? (
          <span className={statusClass}>
            <Check size={12} aria-hidden="true" className={MODULE_ACCENT.reader.text} />
            All sent
          </span>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            aria-label={`${selectLabel} ${HEADING}`}
            onClick={() => {
              setSelected(new Set(allTicked ? [] : unsent));
            }}
          >
            {selectLabel}
          </Button>
        )}
      </div>

      <ul className={listClass}>
        {items.map((item) => {
          const isInReader = inReader.has(item.url);
          const isSent = isInReader || inInstapaper.has(item.url);
          const sentTone = isInReader ? MODULE_ACCENT.reader.text : 'text-muted-foreground';
          const isTicked = selected.has(item.url);
          return (
            <li key={item.url} className="flex items-start gap-1">
              {isSent ? (
                <div className={cn(rowClass, 'min-w-0 flex-1')}>
                  <span aria-hidden="true" className={tickSlotClass}>
                    <Check size={14} className={sentTone} />
                  </span>
                  <ItemText item={item} />
                  <span className={cn(statusClass, 'mt-px', sentTone)}>
                    {isInReader ? 'In Reader' : 'In Instapaper'}
                  </span>
                </div>
              ) : (
                <Button
                  variant="ghost"
                  role="checkbox"
                  aria-checked={isTicked}
                  disabled={busy}
                  className={cn(tickRowClass, 'min-w-0 flex-1')}
                  onKeyDown={ignoreEnter}
                  onClick={() => {
                    toggle(item.url);
                  }}
                >
                  <TickBox
                    ticked={isTicked}
                    busy={busy}
                    testId="further-reading-tick"
                    checkTestId="further-reading-tick-check"
                  />
                  <ItemText item={item} />
                </Button>
              )}
              <OpenLink item={item} />
            </li>
          );
        })}
      </ul>

      <AnimatedHeightCollapse open={count > 0} testId="further-reading-selection">
        <div role="group" aria-label="Selected links" className={barClass}>
          <span className={counterClass}>{shownCount} selected</span>
          <Button
            variant="accent"
            size="sm"
            disabled={busy}
            onClick={() => {
              void send('reader');
            }}
          >
            {sendButtonBody('reader', BookOpen, 'Send to Reader')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              void send('instapaper');
            }}
          >
            {sendButtonBody('instapaper', Send, 'Send to Instapaper')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className={clearClass}
            disabled={busy}
            onClick={() => {
              setSelected(new Set());
            }}
          >
            Clear
          </Button>
        </div>
      </AnimatedHeightCollapse>
    </section>
  );
}

export function FurtherReading(properties: FurtherReadingProperties) {
  return useInstapaperConfigured() ? (
    <Checklist {...properties} />
  ) : (
    <PlainList items={properties.items} />
  );
}
