'use client';

import { BookOpen, Check, ExternalLink } from 'lucide-react';
import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { Button } from '@/components/atoms/button';
import { Spinner } from '@/components/atoms/spinner';
import { MODULE_ACCENT } from '@/lib/modules';
import { useFurtherReadingSendInFlight, useReaderActions } from '@/lib/stores/reader-store';
import type { FurtherReadingDestination, ReaderFurtherReading } from '@/lib/types';
import { SECTION_HEADING_CLASS } from '@/lib/ui/section-heading-class';
import { cn } from '@/lib/utils';

import {
  barClass,
  clearClass,
  counterClass,
  headingRowClass,
  listClass,
  rowClass,
  statusClass,
  tickBoxClass,
  tickRowClass,
  tickSlotClass,
} from './reader-checklist.styles';
import { ignoreEnter } from './wiki-picks';

/**
 * A post's Further reading: the linked pieces the summariser judged worth reading in full, each
 * with what the post uses it for. The overview's last section, and drawn only when there is one.
 *
 * Where this deployment has Instapaper, it is a checklist like Novel ideas and Evidence, with its
 * OWN selection and bar, apart from the wiki's: tick links, then Send to Reader (saved into
 * Instapaper's "To Reader" folder, which the Reader takes in and summarises) or Send to Instapaper
 * (saved to Unread). A link sent anywhere shows where it went and can't be ticked again. Each row
 * has its own open link beside it — a sibling, since a link can't sit inside the row's checkbox
 * button. Without Instapaper it is a plain list of links.
 *
 * Selection is this component's own state, keyed by URL, so collapsing the overview drops it.
 * Whether a send is in the air comes from the store, which outlives a remount; the write itself
 * lives in the store action.
 */

export interface FurtherReadingProperties {
  postId: string;
  items: readonly ReaderFurtherReading[];
  /** URLs already sent to the Reader (Instapaper's "To Reader" folder). */
  sentReader: readonly string[];
  /** URLs already sent to Instapaper's Unread. */
  sentInstapaper: readonly string[];
  /** Whether this deployment holds Instapaper credentials. */
  configured: boolean;
}

const HEADING = 'Further reading';

const plainListClass = 'mt-1 list-disc space-y-1 pl-5 text-sm text-foreground';
const linkClass =
  'font-medium underline decoration-muted-foreground/60 underline-offset-2 hover:decoration-foreground';
const openLinkClass = 'h-7 w-7 shrink-0 text-muted-foreground';
/** One item: the row (a checkbox button, or the sent row) beside its open link. */
const itemClass = 'flex items-center gap-1';

/** The open link every checklist row carries: a new tab, nothing handed to the page it opens. */
function OpenLink({ item }: { item: ReaderFurtherReading }) {
  return (
    <Button asChild variant="ghost" size="icon" className={openLinkClass}>
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${item.title}`}
      >
        <ExternalLink size={14} aria-hidden="true" />
      </a>
    </Button>
  );
}

/** The title over the note — the row's two lines. */
function ItemText({ item }: { item: ReaderFurtherReading }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="font-medium">{item.title}</span>
      {item.note === '' ? null : <span className="text-muted-foreground">{item.note}</span>}
    </span>
  );
}

/** Without Instapaper: each title is the link, its note after it. No ticks, no bar. */
function PlainFurtherReading({ items }: { items: readonly ReaderFurtherReading[] }) {
  return (
    <section>
      <h3 className={SECTION_HEADING_CLASS}>{HEADING}</h3>
      <ul className={plainListClass}>
        {items.map((item) => (
          <li key={item.url}>
            <a href={item.url} target="_blank" rel="noopener noreferrer" className={linkClass}>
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

export function FurtherReading({
  postId,
  items,
  sentReader,
  sentInstapaper,
  configured,
}: FurtherReadingProperties) {
  if (items.length === 0) return null;
  if (!configured) return <PlainFurtherReading items={items} />;
  return (
    <FurtherReadingChecklist
      postId={postId}
      items={items}
      sentReader={sentReader}
      sentInstapaper={sentInstapaper}
    />
  );
}

function FurtherReadingChecklist({
  postId,
  items,
  sentReader,
  sentInstapaper,
}: Omit<FurtherReadingProperties, 'configured'>) {
  const { sendFurtherReading } = useReaderActions();
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const [sending, setSending] = React.useState<FurtherReadingDestination | undefined>();
  const inFlight = useFurtherReadingSendInFlight(postId);
  const busy = sending !== undefined || inFlight;

  const inReader = new Set(sentReader);
  const inInstapaper = new Set(sentInstapaper);
  const unsent = [...new Set(items.map((item) => item.url))].filter(
    (url) => !inReader.has(url) && !inInstapaper.has(url),
  );
  // Only what can still be sent counts as ticked — a link another tab sent meanwhile drops out.
  const ticked = unsent.filter((url) => selected.has(url));
  const count = ticked.length;

  // The bar keeps its last count while it folds away rather than reading "0 selected".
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
      const { unsent: missed } = await sendFurtherReading(postId, destination, ticked);
      // What didn't go stays ticked for a one-press retry; what went is marked by the server row.
      setSelected(new Set(missed));
    } catch {
      // The store has toasted; the ticks stay exactly as they were.
    } finally {
      setSending(undefined);
    }
  };

  const allTicked = count === unsent.length;
  const selectLabel = allTicked ? 'Deselect all' : 'Select all';

  const sendLabel = (destination: FurtherReadingDestination, idle: React.ReactNode) =>
    sending === destination ? (
      <>
        <span aria-hidden="true" className="inline-flex">
          <Spinner size={14} label="Sending" />
        </span>
        Sending…
      </>
    ) : (
      idle
    );

  return (
    <section data-testid="further-reading">
      <div className={headingRowClass} data-testid="further-reading-heading-row">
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
              setSelected(allTicked ? new Set() : new Set([...selected, ...unsent]));
            }}
          >
            {selectLabel}
          </Button>
        )}
      </div>

      <ul className={listClass}>
        {items.map((item) => {
          const where = inReader.has(item.url)
            ? 'reader'
            : inInstapaper.has(item.url)
              ? 'instapaper'
              : undefined;
          if (where !== undefined) {
            const tone = where === 'reader' ? MODULE_ACCENT.reader.text : 'text-muted-foreground';
            return (
              <li key={item.url} className={itemClass}>
                <span className={cn(rowClass, 'min-w-0 flex-1')}>
                  <span aria-hidden="true" className={tickSlotClass}>
                    <Check size={14} className={tone} data-testid="further-reading-sent-mark" />
                  </span>
                  <ItemText item={item} />
                  <span
                    className={cn(statusClass, 'mt-px', tone)}
                    data-testid="further-reading-status"
                  >
                    {where === 'reader' ? 'In Reader' : 'In Instapaper'}
                  </span>
                </span>
                <OpenLink item={item} />
              </li>
            );
          }
          const isTicked = selected.has(item.url);
          return (
            <li key={item.url} className={itemClass}>
              <Button
                variant="ghost"
                role="checkbox"
                aria-checked={isTicked}
                disabled={busy}
                className={tickRowClass}
                onKeyDown={ignoreEnter}
                onClick={() => {
                  toggle(item.url);
                }}
              >
                <span
                  aria-hidden="true"
                  data-testid="further-reading-tick"
                  className={tickBoxClass(isTicked, busy)}
                >
                  {isTicked && <Check size={10} className="text-background" strokeWidth={3} />}
                </span>
                <ItemText item={item} />
              </Button>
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
            {sendLabel(
              'reader',
              <>
                <BookOpen size={14} aria-hidden="true" />
                Send to Reader
              </>,
            )}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              void send('instapaper');
            }}
          >
            {sendLabel('instapaper', 'Send to Instapaper')}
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
