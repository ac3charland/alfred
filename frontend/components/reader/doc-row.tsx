'use client';

import { ArrowUpRight, Inbox, ListChecks, RotateCw } from 'lucide-react';
import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { Badge } from '@/components/atoms/badge';
import { Button } from '@/components/atoms/button';
import { ClickableCard } from '@/components/atoms/clickable-card';
import { ViewLink } from '@/components/tasks/view-link';
import { storyBoardHref } from '@/lib/code/board-links';
import { sessionUrl } from '@/lib/code/links';
import { useAnimatedRowExit } from '@/lib/hooks/use-animated-row-exit';
import {
  type DocEntry,
  type DocLine,
  actionItemsOf,
  canMarkUnread,
  docCaptureNotes,
  docEyebrow,
  docGithubUrl,
  docLine,
  docSession,
  docTitle,
  isUnread,
  storyBadge,
} from '@/lib/reader/docs';
import { settle } from '@/lib/settle';
import { FACTORY_STATE_LABELS, useCodeSessions } from '@/lib/stores/code-store';
import { useReaderDocsActions } from '@/lib/stores/reader-docs-store';
import type { ReaderSummaryState } from '@/lib/types';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';
import { cn } from '@/lib/utils';

import { DocActionItems } from './doc-action-items';
import { SpecVerb } from './doc-verbs';
import { ReaderInboxCapture } from './inbox-capture';
import { PostMarkers } from './post-markers';
import {
  eyebrowClass,
  gistClass,
  hintClass,
  metaClass,
  originalLinkClass,
  placeholderGistClass,
  rowCollapseClass,
  rowCollapseInnerClass,
  rowFadeClass,
  rowShellClass,
  supersededGistClass,
  titleClass,
  verbButtonClass,
  verbRowClass,
} from './post-row.styles';
import { formatPostDate } from './reader-format';
import { useRowHotkeys } from './use-row-hotkeys';

const LINE_CLASS: Readonly<Record<DocLine['tone'], string>> = {
  gist: gistClass,
  superseded: supersededGistClass,
  placeholder: placeholderGistClass,
};

/** The document's ticket, opening on its board; or its project's name, when it has no ticket. */
function Eyebrow({ entry }: { entry: DocEntry }) {
  const { doc, story } = entry;
  const label = docEyebrow(entry);
  if (story?.ref == null) return <span className={eyebrowClass}>{label}</span>;
  return (
    <ViewLink
      href={storyBoardHref(doc.project_id, story.ref)}
      // Its own hit area rather than a taller line, so the eyebrow row keeps its height.
      className={cn(eyebrowClass, 'tap-target hover:underline')}
    >
      {label}
    </ViewLink>
  );
}

/**
 * One spec or spike: its ticket, date and badges, its title and gist, and its verbs. It wears the
 * reading list's row, and leaves with the same collapse. The title opens the document, like Read;
 * the rest of the card does nothing, because the ref beside it is a link of its own.
 */
export function DocRow({
  entry,
  now,
  selected,
  onSelect,
  onExit,
  onRead,
  onImplement,
}: {
  entry: DocEntry;
  now: Date;
  selected: boolean;
  onSelect: (id: string) => void;
  /** The row has begun leaving, so the list can move the selection on. */
  onExit: (id: string) => void;
  /** Open the document. */
  onRead: (id: string) => void;
  onImplement: () => Promise<void>;
}) {
  const { doc } = entry;
  const { id } = doc;
  const { setRead, resummarize } = useReaderDocsActions();
  const sessions = useCodeSessions();
  const [itemsOpen, setItemsOpen] = React.useState(false);
  const [captureOpen, setCaptureOpen] = React.useState(false);
  const shellRef = React.useRef<HTMLDivElement>(null);
  const captureVerbRef = React.useRef<HTMLButtonElement>(null);
  const captureInputRef = React.useRef<HTMLInputElement>(null);
  const panelId = React.useId();
  const captureId = React.useId();

  const unread = isUnread(entry);
  const exit = useAnimatedRowExit(async () => {
    await setRead(id, unread);
  }, usePrefersReducedMotion());

  // A spec already being built can't go back to Unread, so it has no mark to toggle.
  const markable = unread || canMarkUnread(entry);
  const toggleRead = () => {
    if (exit.isExiting) return;
    onExit(id);
    exit.begin();
  };

  const actionItems = actionItemsOf(doc);
  const hasItems = actionItems.length > 0;
  const toggleItems = () => {
    setItemsOpen((open) => !open);
  };
  const openCapture = () => {
    // Already open: the key means "type here", so it goes back to the field.
    if (captureOpen) captureInputRef.current?.focus();
    setCaptureOpen(true);
  };
  const read = () => {
    onRead(id);
  };

  useRowHotkeys(selected, shellRef, {
    open: read,
    archive: markable ? toggleRead : undefined,
    overview: hasItems ? toggleItems : undefined,
    capture: openCapture,
  });

  /** Every verb points the keyboard at its own row first, so the next key acts on this one. */
  const on = (run: () => void) => () => {
    onSelect(id);
    run();
  };
  const hint = (key: string) =>
    selected ? (
      <kbd aria-hidden="true" className={hintClass}>
        {key}
      </kbd>
    ) : null;

  const line = docLine(entry);
  const badge = storyBadge(entry);
  const session = docSession(entry, sessions);
  const summaryState = doc.summary_state as ReaderSummaryState | 'none';
  const noSummary = summaryState === 'failed' || summaryState === 'refused';

  return (
    <div
      data-testid="doc-row-collapse"
      className={cn(rowCollapseClass, exit.isExiting ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]')}
      onTransitionEnd={exit.onCollapseEnd}
    >
      <div className={cn('overflow-hidden', rowCollapseInnerClass)}>
        <div className={cn(rowFadeClass, exit.isExiting && 'opacity-0')}>
          <div
            ref={shellRef}
            role="group"
            aria-label={docTitle(entry)}
            className={rowShellClass({ selected, expanded: itemsOpen, dimmed: noSummary })}
            data-testid="doc-row"
            data-selected={String(selected)}
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <Eyebrow entry={entry} />
              {doc.landed_at !== null && (
                <span className={metaClass}>{formatPostDate(doc.landed_at, now)}</span>
              )}
              {doc.state === 'in_review' && <Badge variant="alert">In review</Badge>}
              {summaryState !== 'none' && <PostMarkers state={summaryState} sent={false} />}
              {doc.updated_since_seen && <Badge variant="accent">Updated</Badge>}
              {badge !== undefined && (
                <Badge variant="accent" className="font-semibold uppercase tracking-wide">
                  {FACTORY_STATE_LABELS[badge]}
                </Badge>
              )}
            </div>
            {/* The margin keeps the title's target out from under the ticket link's. */}
            <ClickableCard
              className="rounded-sm focus-visible:ring-2 touch:mt-2 touch:min-h-11"
              onClick={on(read)}
            >
              <span className={cn('block', titleClass)}>{docTitle(entry)}</span>
            </ClickableCard>
            {line !== undefined && <p className={LINE_CLASS[line.tone]}>{line.text}</p>}

            <div className={verbRowClass}>
              <Button variant="outline" size="sm" className={verbButtonClass} onClick={on(read)}>
                Read
                {hint('o')}
              </Button>

              <SpecVerb entry={entry} onImplement={onImplement} />

              {hasItems && (
                <Button
                  variant="ghost"
                  size="sm"
                  className={cn(verbButtonClass, 'gap-1.5')}
                  aria-expanded={itemsOpen}
                  aria-controls={panelId}
                  onClick={on(toggleItems)}
                >
                  <ListChecks size={14} />
                  {itemsOpen ? 'Hide action items' : `Action items · ${String(actionItems.length)}`}
                  {hint('v')}
                </Button>
              )}

              {noSummary && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(verbButtonClass, 'gap-1.5')}
                  onClick={on(() => {
                    void settle(resummarize(id));
                  })}
                >
                  <RotateCw size={14} />
                  Retry summary
                </Button>
              )}

              {markable && (
                <Button
                  variant="outline"
                  size="sm"
                  className={verbButtonClass}
                  onClick={on(toggleRead)}
                >
                  {unread ? 'Mark read' : 'Mark unread'}
                  {hint('e')}
                </Button>
              )}

              <Button
                ref={captureVerbRef}
                variant="ghost"
                size="sm"
                className={cn(verbButtonClass, 'gap-1.5', captureOpen && 'bg-secondary')}
                aria-expanded={captureOpen}
                aria-controls={captureOpen ? captureId : undefined}
                onClick={on(() => {
                  setCaptureOpen((open) => !open);
                })}
              >
                <Inbox size={14} />
                Add to Inbox
                {hint('a')}
              </Button>

              {session !== undefined && (
                <Button
                  variant="ghost"
                  size="sm"
                  className={cn(verbButtonClass, originalLinkClass)}
                  asChild
                >
                  <a href={sessionUrl(session.id)} target="_blank" rel="noreferrer">
                    {session.label}
                    <ArrowUpRight size={14} />
                  </a>
                </Button>
              )}
            </div>

            {captureOpen && (
              <ReaderInboxCapture
                id={captureId}
                sourceUrl={docGithubUrl(entry)}
                notes={docCaptureNotes(entry)}
                placeholder="Something to do about this document…"
                onClose={() => {
                  setCaptureOpen(false);
                  // Closing unmounts the field that had focus; the verb that opened it takes over.
                  captureVerbRef.current?.focus();
                }}
                inputRef={captureInputRef}
              />
            )}

            {hasItems && (
              <div id={panelId}>
                <AnimatedHeightCollapse open={itemsOpen} testId="doc-action-items">
                  <DocActionItems docId={id} items={actionItems} sent={doc.sent_action_items} />
                </AnimatedHeightCollapse>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
