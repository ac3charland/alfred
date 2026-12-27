'use client';

import { ArrowUpRight, Inbox, RotateCw } from 'lucide-react';
import * as React from 'react';

import { AnimatedHeightCollapse } from '@/components/atoms/animated-height-collapse';
import { Button } from '@/components/atoms/button';
import { ClickableCard } from '@/components/atoms/clickable-card';
import { formatPostDate, formatReadMinutes } from '@/components/reader/reader-format';
import { useAnimatedRowExit } from '@/lib/hooks/use-animated-row-exit';
import { articleArrivalLine, isAwaitingArticle } from '@/lib/reader/article-arrival';
import { readerHotkeyAction } from '@/lib/reader/hotkeys';
import { postOpenLink } from '@/lib/reader/open-link';
import { type PostOverviewOf, overviewOf, summaryKindOf } from '@/lib/reader/overview';
import { researchPhase, researchRetryable } from '@/lib/reader/research';
import { sendUnavailable } from '@/lib/reader/send';
import { VIA_INSTAPAPER, isInstapaperPost, postEyebrow } from '@/lib/reader/source';
import { useInstapaperConfigured } from '@/lib/stores/instapaper-config';
import { useReaderPublications } from '@/lib/stores/reader-settings-store';
import { useReaderActions } from '@/lib/stores/reader-store';
import { useResearchConfigured } from '@/lib/stores/research-config';
import { useWikiConfig } from '@/lib/stores/wiki-store';
import type { ReaderPostListItem, ReaderSummaryState } from '@/lib/types';
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion';
import { cn } from '@/lib/utils';

import { AlertFindings, NOTHING_NOTABLE_LINE } from './alert-findings';
import { ReaderInboxCapture } from './inbox-capture';
import { PostMarkers } from './post-markers';
import { PostOverview } from './post-overview';
import {
  eyebrowClass,
  gistClass,
  hintClass,
  metaClass,
  originalLinkClass,
  overviewFooterClass,
  overviewFooterVerbsClass,
  placeholderGistClass,
  rowCollapseClass,
  rowCollapseInnerClass,
  rowFadeClass,
  rowShellClass,
  summaryStampClass,
  supersededGistClass,
  titleClass,
  verbButtonClass,
  verbRowClass,
} from './post-row.styles';
import { researchLine } from './research-line';
import { RoundupOverview } from './roundup-overview';

/**
 * One row of the reading list: publication, arrival, title, gist — and once opened, the
 * overview. Its primary verb sends the post to the owner's Instapaper, which is where they read;
 * the original stays one quiet link away. An article that came in through Instapaper's To Reader
 * folder is the same row with its site as the eyebrow and "via Instapaper" closing the meta line —
 * every verb, Send included, is the one a newsletter row has. One just sent from another post's
 * Further reading is here before its text: a waiting line, no read time, and Send held.
 *
 * A research post is the same row in four more states. While its report is being written it is
 * the question with a waiting line, Send held (there is nothing to save yet) and a Session link —
 * the Claude Code run — where Original would be; a refused or silent session reads "no report",
 * dimmed, with Retry research in Send's place. Once the report arrives it is an ordinary post,
 * its Session link still in Original's slot.
 *
 * The row owns its own exit animation (archiving collapses before the mutation commits, so the
 * list doesn't jump), its own overview toggle (local `useState`; no cross-row coordination
 * store — more than one row may sit expanded at once, unlike a single-selection queue), its
 * Add-to-Inbox field (local too, for the same reason) and,
 * while it is the selected row, the verb hotkeys. Selection itself belongs to the list, since
 * only one row may hold it and navigation has to work with nothing selected at all.
 */

/**
 * Which list the row is in. The archive's rows are the reading list's rows with one verb
 * reversed — same markers, same overview, same exit — so the two are one component with a
 * variant rather than two that drift apart.
 */
export type PostRowVariant = 'list' | 'archive';

export interface PostRowProperties {
  post: ReaderPostListItem;
  now: Date;
  /** Which list this row is in; the archive reverses the archive verb. Defaults to the list. */
  variant?: PostRowVariant;
  /** Whether the keyboard is pointing at this row. */
  selected?: boolean;
  /** Point the keyboard at this row, or clear the selection entirely. */
  onSelect?: (id: string | null) => void;
  /**
   * The row has begun leaving (archived or sent, or unarchived from the archive). Fired as the exit
   * STARTS, not when it commits, so the list can move the selection on while the collapse plays
   * rather than leaving it on a row that is halfway gone.
   */
  onExit?: (id: string) => void;
}

/**
 * The generated row type carries `summary_state` as a bare `string` — a Postgres CHECK
 * constraint has no type-level shape for the generator to read (see `ReaderSummaryState`'s own
 * doc comment in `lib/types.ts`) — so the row narrows it once, here, rather than threading a
 * `string` through every state-shaped branch below. The CHECK constraint is what makes this
 * narrowing safe: the database will not store anything else.
 */
function summaryState(post: ReaderPostListItem): ReaderSummaryState {
  return post.summary_state as ReaderSummaryState;
}

/**
 * Whether a re-run could do anything. The summariser works from the STORED text, so a post whose
 * body the retention sweep took, or that never had one to begin with, can only fail again — and
 * a verb that is guaranteed to fail is worse than no verb. The route refuses both cases too, for
 * the tab that was left open before the sweep ran.
 */
function canResummarize(post: ReaderPostListItem): boolean {
  return post.text_swept_at === null && post.word_count > 0;
}

/**
 * How a floor state's line ends. Normally with what the owner can still do; for a post whose
 * text has been swept, with why the retry verb they might look for is not there.
 */
function floorStateTail(post: ReaderPostListItem, now: Date): string {
  return post.text_swept_at === null
    ? 'The post is still here; send it or archive it.'
    : `Its text was swept on ${formatPostDate(post.text_swept_at, now)}, so it can't be retried; ` +
        'send it or archive it.';
}

/**
 * The generic clause a floor state falls back to when the tick recorded no `last_error` —
 * `refused` when the API gave no `stop_details.explanation` for the category, `failed` for every
 * other content-shaped miss.
 */
const GENERIC_CLAUSE: Record<'refused' | 'failed', string> = {
  refused: 'the model declined to summarise this one',
  failed: "the model couldn't produce one",
};

/**
 * The floor states' placeholder line, in the gist's place, and a `done` post's own gist. Both
 * `refused`'s and `failed`'s middle clause are drawn from `last_error` when the tick recorded
 * one — the model's own refusal explanation, or the content-shaped failure reason — so the row
 * says exactly what happened rather than a generic apology. A `pending` post that already has a
 * gist is being RE-summarised, and keeps the summary it has until the tick replaces it.
 */
function gistOrPlaceholder(post: ReaderPostListItem, state: ReaderSummaryState, now: Date): string {
  switch (state) {
    case 'pending': {
      return (
        post.gist ?? 'The summary is on its way — send it now, or check back in a few minutes.'
      );
    }
    case 'refused':
    case 'failed': {
      const reason = post.last_error?.trim();
      const clause = reason === undefined || reason === '' ? GENERIC_CLAUSE[state] : reason;
      return `No summary — ${clause}. ${floorStateTail(post, now)}`;
    }
    case 'done': {
      return post.gist ?? '';
    }
  }
}

/** Which treatment the line in the gist's place takes. */
function gistLineClass(post: ReaderPostListItem, state: ReaderSummaryState): string {
  if (state === 'done') return gistClass;
  if (state === 'pending' && post.gist !== null) return supersededGistClass;
  return placeholderGistClass;
}

/** How the stamp says a summary's kind was picked. No entry — nothing was picked — adds nothing. */
const PICK_STAMPS: ReadonlyMap<string | null, string> = new Map([
  ['picked', 'auto-picked'],
  ['failed', 'auto-pick failed'],
]);

/**
 * Where the summary came from: the model, the prompt it was written under, and when. Stored since
 * the first tick and drawn here because a re-summarised row has to visibly change version —
 * otherwise "I re-ran it" and "nothing happened" look the same. A roundup's or an Alerts post's
 * version is named with its kind ("roundup prompt v1"): each kind's prompt is versioned apart, so
 * the number alone would not say which prompt. An essay's reads as it always has — unless its kind
 * was picked for it: then the prompt names its kind whatever it is, followed by whether the pick
 * worked, since that stamp is where the owner sees what Auto-pick chose.
 */
function summaryStamp(post: ReaderPostListItem, now: Date): string | null {
  const parts: string[] = [];
  if (post.model !== null) parts.push(post.model);
  if (post.prompt_version !== null) {
    const kind = summaryKindOf(post);
    const pick = PICK_STAMPS.get(post.summary_kind_pick);
    const prompt = kind === 'essay' && pick === undefined ? 'prompt' : `${kind} prompt`;
    parts.push(`${prompt} v${String(post.prompt_version)}`);
    if (pick !== undefined) parts.push(pick);
  }
  if (post.summarized_at !== null) parts.push(formatPostDate(post.summarized_at, now));
  return parts.length === 0 ? null : parts.join(' · ');
}

/**
 * What an Alerts row reads in the gist's place: its findings, or — for a post the tick filed
 * because it found none — that it was filed. An overview that fails the Alerts guard reads
 * nothing, as a failing essay overview leaves only its gist.
 */
function AlertsLine({ read, superseded }: { read: PostOverviewOf; superseded: boolean }) {
  if (read.kind !== 'alerts') return null;
  if (read.overview.findings.length === 0) {
    return <p className={placeholderGistClass}>{NOTHING_NOTABLE_LINE}</p>;
  }
  return <AlertFindings findings={read.overview.findings} superseded={superseded} />;
}

export function PostRow({
  post,
  now,
  variant = 'list',
  selected = false,
  onSelect,
  onExit,
}: PostRowProperties) {
  const actions = useReaderActions();
  const instapaperConfigured = useInstapaperConfigured();
  const researchConfigured = useResearchConfigured();
  const publications = useReaderPublications();
  const { writable } = useWikiConfig();
  const prefersReducedMotion = usePrefersReducedMotion();
  const [overviewOpen, setOverviewOpen] = React.useState(false);
  // How many times the panel has been opened — the overview's key, so each opening starts with
  // nothing ticked while a closing one keeps its state through the fold (and a send in flight).
  const [openings, setOpenings] = React.useState(0);
  // The Add-to-Inbox field. Its draft lives in the field itself, which mounts only while open.
  const [captureOpen, setCaptureOpen] = React.useState(false);
  const captureVerbRef = React.useRef<HTMLButtonElement>(null);
  const captureInputRef = React.useRef<HTMLInputElement>(null);
  const captureId = React.useId();
  const shellRef = React.useRef<HTMLDivElement>(null);
  // What the card and the Overview verb say they control, so a screen reader can follow the
  // disclosure to the region it opens rather than being told a state with no referent.
  const panelId = React.useId();

  // The mutation the exit is playing for — archiving, or sending (which archives too).
  const commitRef = React.useRef<(() => Promise<unknown>) | null>(null);
  const commit = React.useCallback(async () => {
    await commitRef.current?.();
  }, []);
  const exit = useAnimatedRowExit(commit, prefersReducedMotion);
  const { begin } = exit;

  const archived = variant === 'archive';
  const archiveLabel = archived ? 'Unarchive' : 'Archive';

  // The archive verb, both directions: the same exit collapse, a different write at the end of
  // it. The list is told as the exit STARTS so the selection can move on while it plays.
  const beginArchive = React.useCallback(() => {
    if (exit.isExiting) return;
    commitRef.current = () => (archived ? actions.unarchive(post.id) : actions.archive(post.id));
    onExit?.(post.id);
    begin();
  }, [actions, archived, begin, exit.isExiting, onExit, post.id]);

  const unavailable = sendUnavailable(post, instapaperConfigured);

  /**
   * Send to Instapaper. From the reading list it leaves the way Archive does — the same collapse,
   * a different write at the end of it — because a sent post is archived. From the archive there
   * is nowhere for it to go, so it sends in place and the badge appears on the row. A second press
   * while a send is in flight is absorbed: the exit guard on the list, the store's own in-flight
   * send in the archive.
   */
  const beginSend = React.useCallback(() => {
    if (unavailable !== undefined) return;
    if (archived) {
      void actions.sendToInstapaper(post.id).catch(() => {
        // Deliberately silent here: the store rolls the row back and toasts in the route's words.
      });
      return;
    }
    if (exit.isExiting) return;
    commitRef.current = () => actions.sendToInstapaper(post.id);
    onExit?.(post.id);
    begin();
  }, [actions, archived, begin, exit.isExiting, onExit, post.id, unavailable]);

  const resummarize = React.useCallback(() => {
    void actions.resummarize(post.id).catch(() => {
      // Deliberately silent here: the store rolls the row back and toasts, and the row has
      // nothing further to do — but the rejection still has to be absorbed.
    });
  }, [actions, post.id]);

  const retryResearch = React.useCallback(() => {
    void actions.retryResearch(post.id).catch(() => {
      // Deliberately silent here: the store rolls the row back and toasts in the route's words.
    });
  }, [actions, post.id]);

  const link = postOpenLink(post);
  const href = link.href;
  // The same link, the same key and the same stamp; only a research post's names the run instead.
  const linkLabel = link.kind === 'session' ? 'Session' : 'Original';

  /**
   * Follow the Original link. A click lets the anchor navigate natively; the `o` key opens the tab
   * itself, because the anchor may sit inside a collapsed — inert — panel where a synthetic click
   * would do nothing. Both stamp `opened_at`.
   */
  const openOriginal = React.useCallback(
    (via: 'click' | 'key') => {
      if (href === undefined) return;
      if (via === 'key') globalThis.open(href, '_blank', 'noopener,noreferrer');
      onSelect?.(post.id);
      actions.markOpened(post.id);
    },
    [actions, href, onSelect, post.id],
  );
  const state = summaryState(post);
  const phase = researchPhase(post, now);
  // A research post is awaiting its report from the dispatch until the delivery, however that
  // goes: running, refused, or silent. It has no summary state worth reading until then.
  const awaitingReport = phase !== undefined && phase !== 'done';
  const noReport = researchRetryable(phase);
  // An article sent to the Reader is on the list before its text is fetched.
  const awaitingArticle = isAwaitingArticle(post);
  const awaitingBody = awaitingReport || awaitingArticle;
  // A re-summarising row keeps its previous overview too: the panel is about the summary that is
  // being replaced, and pulling it out from under the owner mid-run would be the same blanking
  // the pending gist avoids.
  const keepsSummary = state === 'done' || (state === 'pending' && post.gist !== null);
  // Read by the kind the summary was written under, never the publication's current one.
  const read: PostOverviewOf = keepsSummary ? overviewOf(post) : { kind: 'none' };
  // An Alerts row draws its findings in the gist's place and has nothing to send — there is
  // nothing to read later in a sale notice.
  const alertsRow = keepsSummary && summaryKindOf(post) === 'alerts';
  const sendable = !alertsRow;
  const dimmed = state === 'failed' || state === 'refused' || noReport;

  const retryable = (state === 'failed' || state === 'refused') && canResummarize(post);
  const stamp = state === 'done' ? summaryStamp(post, now) : null;
  const rerunnable = state === 'done' && canResummarize(post);
  const hasFooter = stamp !== null || rerunnable;
  // An Alerts post has no sections: its panel is the footer alone.
  const hasOverview = read.kind === 'essay' || read.kind === 'roundup';
  /**
   * Whether there is anything to disclose at all. The panel holds the overview AND the summary's
   * stamp with its re-run verb, so a done row whose overview failed the guard still has one —
   * and the verb, the `v` key and the card's own disclosure all key off this single question, so
   * none of them can offer to open something that isn't there or hide something that is.
   */
  const hasPanel = hasOverview || hasFooter;
  const panelOpen = hasPanel && overviewOpen;
  // Original (or Session) never makes a panel of its own: it rides in the footer of one that exists for other
  // reasons, and otherwise ends the verb row — so every row with a link has exactly one way out.
  const originalInPanel = hasPanel && href !== undefined;

  const toggleOverview = React.useCallback(() => {
    if (!hasPanel) return;
    if (!panelOpen) setOpenings((count) => count + 1);
    setOverviewOpen((open) => !open);
  }, [hasPanel, panelOpen]);

  /** `a`: open the field, or — already open — put the cursor back in it. */
  const openCapture = React.useCallback(() => {
    if (captureOpen) captureInputRef.current?.focus();
    else setCaptureOpen(true);
  }, [captureOpen]);

  /** Escape in the field: close it and hand focus back to the verb that opened it. */
  const closeCapture = React.useCallback(() => {
    setCaptureOpen(false);
    captureVerbRef.current?.focus();
  }, []);

  // Bring the selected row into view when the keyboard walks onto it. `nearest` scrolls the
  // least that makes the row visible, so a row already on screen doesn't jump under the owner.
  React.useEffect(() => {
    if (!selected) return;
    const node = shellRef.current;
    // `scrollIntoView` is unimplemented under jsdom, so feature-detect before calling.
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [selected]);

  // The verb hotkeys, live only while this row is the selected one — so exactly one row-level
  // listener is ever attached, however long the list is. Navigation and Escape are the list's,
  // since they have to work when nothing is selected at all.
  React.useEffect(() => {
    if (!selected) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const action = readerHotkeyAction(event);
      switch (action) {
        case 'send': {
          if (!sendable || unavailable !== undefined) break;
          event.preventDefault();
          beginSend();
          break;
        }
        case 'open': {
          // The link's own target and stamp, through the function the link shares — so the key
          // and the link cannot drift apart. A post with nowhere to point has no link, and the
          // key does nothing.
          if (href === undefined) break;
          event.preventDefault();
          openOriginal('key');
          break;
        }
        case 'archive': {
          event.preventDefault();
          beginArchive();
          break;
        }
        case 'overview': {
          if (!hasPanel) break;
          event.preventDefault();
          toggleOverview();
          break;
        }
        case 'capture': {
          // Default prevented so the `a` isn't typed into the field it just focused.
          event.preventDefault();
          openCapture();
          break;
        }
        default: {
          // `next` / `previous` / `deselect` belong to the list.
          break;
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [
    selected,
    hasPanel,
    sendable,
    unavailable,
    href,
    beginSend,
    openOriginal,
    beginArchive,
    toggleOverview,
    openCapture,
  ]);

  /** The key that runs a verb, beside its label — on the selected row only, desktop only. */
  const hint = (key: string) =>
    selected ? (
      <kbd aria-hidden="true" className={hintClass}>
        {key}
      </kbd>
    ) : null;

  /** The Original (or Session) link, wherever it sits. Absent when there is nowhere to point. */
  const original =
    href === undefined ? null : (
      <Button variant="ghost" size="sm" className={cn(verbButtonClass, originalLinkClass)} asChild>
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            openOriginal('click');
          }}
        >
          <ArrowUpRight size={14} />
          {linkLabel}
          {hint('o')}
        </a>
      </Button>
    );

  return (
    <div
      data-testid="reader-row-collapse"
      className={cn(rowCollapseClass, exit.isExiting ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]')}
      onTransitionEnd={exit.onCollapseEnd}
    >
      <div className={cn('overflow-hidden', rowCollapseInnerClass)}>
        <div className={cn(rowFadeClass, exit.isExiting && 'opacity-0')}>
          <div
            ref={shellRef}
            className={rowShellClass({ selected, expanded: panelOpen, dimmed })}
            data-testid="reader-row"
            data-selected={String(selected)}
          >
            <ClickableCard
              // Only a card that actually discloses something claims to: on a row with no panel
              // the click still selects, and an `aria-expanded` there would promise a region
              // that never appears.
              aria-expanded={hasPanel ? panelOpen : undefined}
              aria-controls={hasPanel ? panelId : undefined}
              onClick={() => {
                // One gesture, two effects: the click points the keyboard here AND toggles the
                // overview, so a mouse and a keyboard owner never disagree about which row is
                // live. Selection is not cleared by a second click — that is Escape's job.
                onSelect?.(post.id);
                toggleOverview();
              }}
            >
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className={eyebrowClass}>{postEyebrow(post, publications)}</span>
                <span className={metaClass}>
                  {formatPostDate(post.received_at, now)}
                  {/* No body yet, so no read time to promise. */}
                  {!awaitingBody && ` · ${formatReadMinutes(post.word_count)}`}
                  {isInstapaperPost(post) && ` · ${VIA_INSTAPAPER}`}
                </span>
                <PostMarkers
                  state={state}
                  phase={phase}
                  fetching={awaitingArticle}
                  sent={post.instapaper_sent_at !== null}
                />
              </div>
              <p className={titleClass}>{post.title}</p>
              {alertsRow ? (
                <AlertsLine read={read} superseded={state === 'pending'} />
              ) : (
                <p className={awaitingBody ? placeholderGistClass : gistLineClass(post, state)}>
                  {awaitingArticle
                    ? articleArrivalLine(post, now)
                    : (researchLine(post, phase) ?? gistOrPlaceholder(post, state, now))}
                </p>
              )}
            </ClickableCard>

            <div className={verbRowClass} data-testid="reader-row-verbs">
              {/* A post with no report has nothing to send and — unlike one still being written —
                  no report coming, so Retry research stands in Send's place. */}
              {!noReport && sendable && (
                <Button
                  variant="outline"
                  size="sm"
                  className={verbButtonClass}
                  disabled={unavailable !== undefined}
                  title={unavailable}
                  onClick={() => {
                    onSelect?.(post.id);
                    beginSend();
                  }}
                >
                  Send to Instapaper
                  {/* No keycap on a disabled verb: `i` does nothing while it can't run. */}
                  {unavailable === undefined && hint('i')}
                </Button>
              )}

              {hasPanel && (
                <Button
                  variant="ghost"
                  size="sm"
                  className={verbButtonClass}
                  aria-expanded={panelOpen}
                  aria-controls={panelId}
                  onClick={() => {
                    // Every verb points the keyboard at its own row first, so the key that acts
                    // on the selected row acts on the one just clicked — `v` on the panel this
                    // click opened, not on whichever row the keyboard was left on.
                    onSelect?.(post.id);
                    toggleOverview();
                  }}
                >
                  {panelOpen ? 'Hide overview' : 'Overview'}
                  {hint('v')}
                </Button>
              )}

              {retryable && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(verbButtonClass, 'gap-1.5')}
                  onClick={() => {
                    onSelect?.(post.id);
                    resummarize();
                  }}
                >
                  <RotateCw size={14} />
                  Retry summary
                </Button>
              )}

              {noReport && researchConfigured && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(verbButtonClass, 'gap-1.5')}
                  onClick={() => {
                    onSelect?.(post.id);
                    retryResearch();
                  }}
                >
                  <RotateCw size={14} />
                  Retry research
                </Button>
              )}

              <Button
                variant="outline"
                size="sm"
                className={verbButtonClass}
                onClick={() => {
                  onSelect?.(post.id);
                  beginArchive();
                }}
              >
                {archiveLabel}
                {hint('e')}
              </Button>

              {/* After Archive rather than before it: on a phone Send, Overview and Archive keep
                  their one line, and this is the verb that wraps. */}
              <Button
                ref={captureVerbRef}
                variant="ghost"
                size="sm"
                className={cn(verbButtonClass, 'gap-1.5', captureOpen && 'bg-secondary')}
                aria-expanded={captureOpen}
                // Only while open: the field is mounted only then, and a dangling id points nowhere.
                aria-controls={captureOpen ? captureId : undefined}
                onClick={() => {
                  onSelect?.(post.id);
                  setCaptureOpen((open) => !open);
                }}
              >
                <Inbox size={14} />
                Add to Inbox
                {hint('a')}
              </Button>

              {!originalInPanel && original}
            </div>

            {/* Under the verbs and outside the overview's collapse, so every row has it — pending,
                failed and research rows included, which have no panel to put it in. */}
            {captureOpen && (
              <ReaderInboxCapture
                id={captureId}
                post={post}
                onClose={closeCapture}
                inputRef={captureInputRef}
              />
            )}

            {/* The id the card and the Overview verb point at sits on a plain wrapper rather than
                on the collapse itself, so the shared atom keeps its own small prop surface. */}
            {hasPanel && (
              <div id={panelId}>
                <AnimatedHeightCollapse open={panelOpen} testId="reader-row-overview">
                  {read.kind === 'essay' && (
                    <PostOverview
                      key={openings}
                      overview={read.overview}
                      post={post}
                      writable={writable}
                      instapaperConfigured={instapaperConfigured}
                    />
                  )}
                  {read.kind === 'roundup' && (
                    <RoundupOverview
                      key={openings}
                      overview={read.overview}
                      post={post}
                      instapaperConfigured={instapaperConfigured}
                    />
                  )}
                  {(hasFooter || originalInPanel) && (
                    <div className={overviewFooterClass}>
                      <div className={overviewFooterVerbsClass}>
                        {originalInPanel && original}
                        {rerunnable && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="gap-1.5"
                            onClick={() => {
                              onSelect?.(post.id);
                              resummarize();
                            }}
                          >
                            <RotateCw size={14} />
                            Re-summarise
                          </Button>
                        )}
                      </div>
                      {stamp !== null && <span className={summaryStampClass}>{stamp}</span>}
                    </div>
                  )}
                </AnimatedHeightCollapse>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
