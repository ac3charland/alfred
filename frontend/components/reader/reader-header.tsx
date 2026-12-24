'use client';

import { BookOpen } from 'lucide-react';
import * as React from 'react';

import { StatusDot, type StatusDotState } from '@/components/atoms/status-dot';
import { ViewHeading } from '@/components/atoms/view-heading';
import { formatElapsed } from '@/components/comms/comms-format';
import { accountHealth, heldNow } from '@/lib/comms';
import {
  type InstapaperHealthReading,
  type SummariserReading,
  type SummariserState,
  instapaperHealth,
  summariserStalled,
} from '@/lib/reader/health';
import type {
  CommAccount,
  ReaderHealth,
  ReaderHealthSnapshot,
  ReaderPostListItem,
} from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * The reading list's masthead: what the view holds, and whether anything behind it can be
 * trusted right now.
 *
 * Two dots, because the Reader has two ways of going quiet and they need different fixes: the
 * mailbox can stop delivering (nothing new arrives at all) and the summariser can stop working
 * (posts arrive and sit unsummarised). An empty list looks identical under either, which is
 * exactly why the module needs this line at all. A third, on a deployment whose To Reader leg has
 * run: Instapaper refusing alfred is a third fix again, and while it lasts newsletters still flow,
 * so it must not read as the summariser stalling.
 *
 * Beneath the dots, a sentence per state that is not live — a coloured dot says that something
 * is wrong and never what or what to do about it. The module's own banner, which says more and
 * says it louder, sits above this block and is the view's to render.
 */

/**
 * The Reader's name for the mailbox, which the account calls something shorter of its own. Shared
 * with the banner, so the two surfaces cannot end up calling the same mailbox different things.
 */
export const GMAIL_LABEL = 'Gmail (personal)';

/** The summariser's state in the words the header uses, so the dot and the sentence agree. */
const SUMMARISER_WORD: Record<SummariserState, string> = {
  live: 'live',
  stalled: 'stalled',
  never: 'never ran',
};

/**
 * Amber for both ways of not working. The dot's tone only has to separate "fine" from "not
 * fine" — which of the two it is, and what to do about it, is the label's and the sentence's
 * job, and they say it in words rather than in a hue.
 */
const SUMMARISER_TONE: Record<SummariserState, StatusDotState> = {
  live: 'live',
  stalled: 'stale',
  never: 'stale',
};

/** An error string as its writer phrased it, sentence-terminated by the line that quotes it. */
function reason(error: string | null, fallback: string): string {
  const written = error?.trim().replace(/[!.?]+$/, '');
  return written === undefined || written === '' ? fallback : written;
}

/** Why the mailbox is in the state it is — the dot's hover/focus title, in the Comms treatment. */
function gmailReason(account: CommAccount, now: Date): string {
  if (accountHealth(account, now) === 'erroring') {
    const when =
      account.last_error_at === null ? '' : ` (${formatElapsed(account.last_error_at, now)})`;
    return `${GMAIL_LABEL} — ${account.last_error ?? 'The last poll failed'}${when}`;
  }
  if (account.last_seen_at === null) return `${GMAIL_LABEL} — Never polled successfully`;
  return `${GMAIL_LABEL} — Last synced ${formatElapsed(account.last_seen_at, now)}`;
}

/** What one unhealthy mailbox says, in the Reader's voice: what stops, and what it takes to start. */
function gmailSentence(account: CommAccount, now: Date): string | null {
  const state = accountHealth(account, now);
  if (state === 'live') return null;

  if (state === 'erroring') {
    const when =
      account.last_error_at === null ? 'recently' : formatElapsed(account.last_error_at, now);
    return (
      `${GMAIL_LABEL} stopped ingesting ${when} — ${reason(account.last_error, 'the poll was refused')}. ` +
      'Nothing new reaches the Reader until it is re-authorized.'
    );
  }

  const silence =
    account.last_seen_at === null
      ? 'has never synced'
      : `last synced ${formatElapsed(account.last_seen_at, now)}`;
  return (
    `${GMAIL_LABEL} ${silence} — the poll has stopped running. Nothing new reaches the Reader ` +
    'until it starts again.'
  );
}

/**
 * Why the summariser is in the state it is — the dot's hover/focus title. A stall names the same
 * cause the sentence beneath it does, so hovering the dot never contradicts the line; a working
 * summariser quotes its last clean pass.
 */
function summariserReason(
  health: ReaderHealth | undefined,
  stall: SummariserReading,
  now: Date,
): string {
  if (stall.state === 'never') return 'The summariser has never run — the tick has never fired';
  if (stall.state === 'stalled') {
    return `${stall.cause} (${formatElapsed(stall.since, now)})`;
  }
  const success = health?.last_success_at ?? null;
  return success === null
    ? 'Running — no clean pass recorded yet'
    : `Last clean run ${formatElapsed(success, now)}`;
}

/**
 * What a summariser that is not live says: when it stopped, why, and what still happens. The why
 * is the stall rules' own `cause`, rendered verbatim — the banner above renders that same string,
 * so the two surfaces cannot blame different things for one stall.
 */
function summariserSentence(stall: SummariserReading, now: Date): string | null {
  if (stall.state === 'live') return null;
  if (stall.state === 'never') return "The summariser has never run — check the Worker's cron.";

  return (
    `Summariser stalled ${formatElapsed(stall.since, now)} — ${stall.cause}. ` +
    'Posts are still arriving; none are being summarised.'
  );
}

/** The source's name beside its dot, and the start of every line about it. */
export const INSTAPAPER_LABEL = 'Instapaper';

/** How an Instapaper failure ends: where the articles are while it lasts. */
const ARTICLES_WAIT = "Articles wait there until it's fixed.";

/**
 * The Instapaper dot's hover/focus title. A live leg says when it last read To Reader; a failing
 * one quotes the failure and how long ago it was written, in the mailbox dot's form.
 */
function instapaperReason(
  reading: Exclude<InstapaperHealthReading, { state: 'hidden' }>,
  now: Date,
): string {
  if (reading.state === 'live') {
    return `${INSTAPAPER_LABEL} — To Reader last checked ${formatElapsed(reading.checkedAt, now)}`;
  }
  return `${INSTAPAPER_LABEL} — ${reading.error} (${formatElapsed(reading.errorAt, now)})`;
}

/**
 * The one line a failing leg owes the owner: since when, why, and where the articles are. Counted
 * from the last success, because a failing leg re-stamps its error every tick; a leg that never
 * succeeded has no "since", so its line says it can't take articles rather than that it stopped.
 */
function instapaperSentence(
  reading: Extract<InstapaperHealthReading, { state: 'erroring' }>,
  now: Date,
): string {
  const opening =
    reading.since === null
      ? `${INSTAPAPER_LABEL} can't take articles from To Reader`
      : `${INSTAPAPER_LABEL} stopped taking articles from To Reader ${formatElapsed(reading.since, now)}`;
  return `${opening} — ${reading.error}. ${ARTICLES_WAIT}`;
}

export interface ReaderHeaderProperties {
  snapshot: ReaderHealthSnapshot;
  /** The posts the stall rules read — a claimed post waiting is one of the three signals. */
  posts: ReaderPostListItem[];
  now: Date;
  /** The view's own count line, phrased by the view that owns the list. */
  description: string;
  /**
   * When the health snapshot's most recently STARTED reconcile attempt began, successful or not
   * — `null` between attempts. Held against the mailbox dot for a short grace window (`heldNow`)
   * so a returning tab's reconnect doesn't flash it offline for the moment the read itself takes
   * — ALF-252.
   */
  reconcileStartedAt?: string | null | undefined;
  /** The view's own controls over its list, beside the dots. */
  controls?: React.ReactNode;
}

export function ReaderHeader({
  snapshot,
  posts,
  now,
  description,
  reconcileStartedAt = null,
  controls,
}: ReaderHeaderProperties) {
  const { account, health } = snapshot;
  const stall = summariserStalled(health, posts, now);
  // The mailbox dot's own clock: held at a reconcile's own start for a short grace window so a
  // returning tab's reconnect never flashes it offline — see `heldNow` / ALF-252. The summariser
  // dot is untouched: its cron isn't governed by this tab's own reconnect at all.
  const gmailNow = heldNow(now, reconcileStartedAt);
  const gmail = account === undefined ? undefined : accountHealth(account, gmailNow);
  const instapaper = instapaperHealth(health);

  const notes: { key: string; tone: 'amber' | 'red'; text: string }[] = [];
  const summariser = summariserSentence(stall, now);
  if (summariser !== null) notes.push({ key: 'summariser', tone: 'amber', text: summariser });
  if (account !== undefined) {
    const sentence = gmailSentence(account, gmailNow);
    if (sentence !== null) {
      notes.push({
        key: 'gmail',
        tone: gmail === 'erroring' ? 'red' : 'amber',
        text: sentence,
      });
    }
  }
  if (instapaper.state === 'erroring') {
    notes.push({ key: 'instapaper', tone: 'red', text: instapaperSentence(instapaper, now) });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ViewHeading icon={BookOpen} title="Reader" description={description} accent="reader" />

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-3" data-testid="reader-health-dots">
            <StatusDot
              state={SUMMARISER_TONE[stall.state]}
              label="summariser"
              // The summariser's own three words, not the dot's three tones: amber covers both
              // "stalled" and "never ran" here, so the tone word alone would not say which.
              stateLabel={SUMMARISER_WORD[stall.state]}
              title={summariserReason(health, stall, now)}
            />
            {/* No account row means the mailbox was never provisioned — there is no dot to draw. */}
            {account !== undefined && gmail !== undefined && (
              <StatusDot
                state={gmail}
                label={GMAIL_LABEL}
                title={gmailReason(account, gmailNow)}
                elapsed={
                  gmail !== 'live' && account.last_seen_at !== null
                    ? formatElapsed(account.last_seen_at, gmailNow)
                    : undefined
                }
              />
            )}
            {/* Hidden until the To Reader leg has stamped anything — never on a deployment
                without the Instapaper secrets. */}
            {instapaper.state !== 'hidden' && (
              <StatusDot
                state={instapaper.state}
                label={INSTAPAPER_LABEL}
                title={instapaperReason(instapaper, now)}
                elapsed={
                  instapaper.state === 'erroring' && instapaper.since !== null
                    ? formatElapsed(instapaper.since, now)
                    : undefined
                }
              />
            )}
          </div>
          {controls}
        </div>
      </div>

      {notes.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="reader-health-notes">
          {notes.map((note) => (
            <p
              key={note.key}
              className={cn(
                'text-[13px] leading-relaxed',
                note.tone === 'red' ? 'text-accent-red' : 'text-accent-amber',
              )}
            >
              {note.text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
