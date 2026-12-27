'use client';

import { ArrowUpRight, BookOpen, Check } from 'lucide-react';
import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { Button } from '@/components/atoms/button';
import type { FurtherReadingDestination } from '@/lib/api/reader-schemas';
import { MODULE_ACCENT } from '@/lib/modules';
import {
  useFurtherReadingSendInFlight,
  useInstapaperConfigured,
  useReaderActions,
} from '@/lib/stores/reader-store';
import type { ReaderFurtherReading } from '@/lib/types';
import { SECTION_HEADING_CLASS } from '@/lib/ui/section-heading-class';
import { cn } from '@/lib/utils';

import { SendingLabel, TickBox, ignoreEnter, useRefocusAfterSend } from './reader-checklist';
import {
  barClass,
  bulletListClass,
  clearClass,
  counterClass,
  headingRowClass,
  listClass,
  rowClass,
  statusClass,
  tickRowClass,
  tickSlotClass,
} from './reader-checklist.styles';

/**
 * A post's further reading: the linked pieces worth reading in full, as a checklist with two
 * sends. **Send to Reader** files the ticked links where the Reader takes them in and summarises
 * them; **Send to Instapaper** saves them to read there. Its selection is its own — ticking a link
 * never ticks a wiki bullet, and neither bar can send the other's picks.
 *
 * A link sent either way is out of the selection for good and says where it went. Each item keeps
 * an open link beside its checkbox (never inside it: the row's button is the tick). On a
 * deployment that cannot reach Instapaper there is nothing to send, so the section is a plain
 * list of links.
 */

const HEADING = 'Further reading';

export interface FurtherReadingProperties {
  postId: string;
  /** In the order the post links them; each URL once. */
  items: readonly ReaderFurtherReading[];
  /** The URLs already saved for the Reader. */
  sentToReader: readonly string[];
  /** The URLs already saved to Instapaper. */
  sentToInstapaper: readonly string[];
}

export function FurtherReading(properties: FurtherReadingProperties) {
  const configured = useInstapaperConfigured();
  return (
    <section>
      {configured ? <Checklist {...properties} /> : <LinkList items={properties.items} />}
    </section>
  );
}

/** A link out of the app, to a page the post itself linked. */
function OutLink({
  href,
  children,
  ...anchor
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a {...anchor} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function LinkList({ items }: { items: readonly ReaderFurtherReading[] }) {
  return (
    <>
      <h3 className={SECTION_HEADING_CLASS}>{HEADING}</h3>
      <ul className={bulletListClass}>
        {items.map((item) => (
          <li key={item.url}>
            <OutLink
              href={item.url}
              className="font-medium underline decoration-muted-foreground/60 underline-offset-2"
            >
              {item.title}
            </OutLink>
            {item.note !== '' && <span className="text-muted-foreground"> — {item.note}</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

/** An item's two lines. */
function ItemText({ item }: { item: ReaderFurtherReading }) {
  return (
    <span className="min-w-0 flex-1 break-words">
      <span className="block font-medium">{item.title}</span>
      <span className="block text-muted-foreground">{item.note}</span>
    </span>
  );
}

/** Where a sent item went. The Reader is named in the module's green; Instapaper is muted. */
function SentItem({
  item,
  destination,
}: {
  item: ReaderFurtherReading;
  destination: FurtherReadingDestination;
}) {
  const tone = destination === 'reader' ? MODULE_ACCENT.reader.text : 'text-muted-foreground';
  return (
    <div className={cn(rowClass, 'min-w-0 flex-1')}>
      <span aria-hidden="true" className={tickSlotClass}>
        <Check size={14} className={tone} />
      </span>
      <ItemText item={item} />
      <span className={cn(statusClass, tone, 'mt-px')}>
        <Check size={12} aria-hidden="true" />
        {destination === 'reader' ? 'In Reader' : 'In Instapaper'}
      </span>
    </div>
  );
}

function Checklist({ postId, items, sentToReader, sentToInstapaper }: FurtherReadingProperties) {
  const { sendFurtherReading } = useReaderActions();
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  /** Which send this mount pressed, so that button alone reads "Sending…". */
  const [pressed, setPressed] = React.useState<FurtherReadingDestination>();
  const inFlight = useFurtherReadingSendInFlight(postId);
  const { rootRef, refocus } = useRefocusAfterSend();
  const busy = pressed !== undefined || inFlight;

  const inReader = new Set(sentToReader);
  const inInstapaper = new Set(sentToInstapaper);
  const sentTo = (url: string): FurtherReadingDestination | undefined => {
    if (inReader.has(url)) return 'reader';
    return inInstapaper.has(url) ? 'instapaper' : undefined;
  };
  const unsent = items.map((item) => item.url).filter((url) => sentTo(url) === undefined);
  // Only what can still be sent counts as ticked — a link another tab sent meanwhile drops out.
  const ticked = unsent.filter((url) => selected.has(url));
  const count = ticked.length;
  const allTicked = count === unsent.length;
  const selectLabel = allTicked ? 'Deselect all' : 'Select all';

  // The bar keeps its last count while it folds away, rather than reading "0 selected" for the
  // length of the collapse.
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
    setPressed(destination);
    try {
      const result = await sendFurtherReading(postId, destination, ticked);
      // What did not go stays ticked, so trying again is one press.
      setSelected(new Set(result.unsent));
      refocus();
    } catch {
      // The store has toasted; the ticks stay exactly as they were.
    } finally {
      setPressed(undefined);
    }
  };

  const sendButton = (
    destination: FurtherReadingDestination,
    variant: 'accent' | 'outline',
    label: React.ReactNode,
  ) => (
    <Button
      variant={variant}
      size="sm"
      disabled={busy}
      onClick={() => {
        void send(destination);
      }}
    >
      {pressed === destination ? <SendingLabel /> : label}
    </Button>
  );

  return (
    <div ref={rootRef}>
      <div
        className={headingRowClass}
        data-testid="further-reading-heading-row"
        data-heading-row=""
        tabIndex={-1}
      >
        <h3 className={SECTION_HEADING_CLASS}>{HEADING}</h3>
        {unsent.length === 0 ? (
          <span className={statusClass}>
            <Check size={12} aria-hidden="true" />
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
          const destination = sentTo(item.url);
          const isTicked = selected.has(item.url);
          return (
            <li key={item.url} className="flex items-start gap-1">
              {destination === undefined ? (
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
                  <TickBox ticked={isTicked} busy={busy} testId="further-reading-tick" />
                  <ItemText item={item} />
                </Button>
              ) : (
                <SentItem item={item} destination={destination} />
              )}
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 shrink-0 text-muted-foreground"
                asChild
              >
                <OutLink href={item.url} aria-label={`Open ${item.title}`}>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </OutLink>
              </Button>
            </li>
          );
        })}
      </ul>

      <AnimatedHeightCollapse open={count > 0} testId="further-reading-selection">
        <div role="group" aria-label="Selected links" className={barClass}>
          <span className={counterClass}>{shownCount} selected</span>
          {sendButton(
            'reader',
            'accent',
            <>
              <BookOpen size={14} aria-hidden="true" />
              Send to Reader
            </>,
          )}
          {sendButton('instapaper', 'outline', 'Send to Instapaper')}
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
    </div>
  );
}
