import type { CommMessage, CommPersonWithHandles } from '@/lib/types';

import { resolvePerson } from './people';
import { isReclassifyPending } from './rerun';

/**
 * The per-row markers the queue draws beside a message — all DERIVED, none stored. Each one
 * names a way the module can be wrong about a row, so the row says so on its face rather than
 * looking like an ordinary judged message.
 */

/** Messages are swept whole at this age; nothing survives it, in any tier. */
export const RETENTION_DAYS = 60;

/** A still-queued row inside this many days of the sweep is marked as expiring. */
export const EXPIRY_WARNING_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Whether a row is inside its last week, and how long it has left. */
export interface ExpiryMarker {
  /** True once the retention sweep is `EXPIRY_WARNING_DAYS` or less away. */
  soon: boolean;
  /**
   * Whole days until the sweep deletes the row, rounded DOWN so the marker never promises more
   * time than remains. Zero means "today"; a negative value means the sweep is overdue.
   */
  daysUntilDeletion: number;
}

/**
 * How close a message is to being deleted. The sweep is blanket — a row surviving 53 days in a
 * loud tier is the more alarming case, so this is applied to every tier rather than only the
 * undated one. It mitigates and does not prevent: a week of not looking still loses the row.
 */
export function expiresSoon(message: CommMessage, now: Date): ExpiryMarker {
  const deletesAt = new Date(message.received_at).getTime() + RETENTION_DAYS * MS_PER_DAY;
  const remaining = deletesAt - now.getTime();
  return {
    soon: remaining <= EXPIRY_WARNING_DAYS * MS_PER_DAY,
    daysUntilDeletion: Math.floor(remaining / MS_PER_DAY),
  };
}

/**
 * The message reached a tier with nothing behind it — the classification ceiling was hit, or
 * the body never decoded. It is queued rather than shelved, because unknown is not nothing.
 */
export function isUnjudged(message: CommMessage): boolean {
  return message.judged_by === 'unjudged';
}

/** The model declined to judge the message. Shelved, but flagged rather than silent. */
export function isRefused(message: CommMessage): boolean {
  return message.judged_by === 'refusal';
}

/**
 * The deterministic header filter shelved this, not the model — so it carries no verdict and
 * must stay distinguishable on the shelf from mail that was actually judged.
 */
export function isFiltered(message: CommMessage): boolean {
  return message.filtered_reason !== null;
}

/**
 * An attachment with no text beside it: the message was classified with the attachment named,
 * but alfred cannot read what it is asking. Open it at the source.
 */
export function attachmentNotRead(message: CommMessage): boolean {
  return message.has_attachments && message.body.trim() === '';
}

/**
 * The body failed to decode. The row is stored and marked anyway — a skipped message is a
 * false negative that leaves no trace.
 */
export function decodeFailed(message: CommMessage): boolean {
  return !message.body_extracted;
}

/**
 * Every marker a row can carry, as data. The row's chips and a collapsed conversation's rolled-up
 * chips are both rendered from these, so a chip can't look different on a conversation and on
 * the message it came from.
 */
export type RowMarkerKind =
  | 'rerun-pending'
  | 'priority'
  | 'unjudged'
  | 'attachment'
  | 'decode-failed'
  | 'expiry'
  | 'refused'
  | 'filtered';

/**
 * The markers one row carries, in the order the row draws them.
 *
 * A pending re-run leads, because it qualifies every other chip: they describe a verdict that is
 * about to be replaced. The expiry marker is dropped once a row has left the queue, and refused
 * and filtered are shelf-only — a queued row can never be either.
 */
export function rowMarkerKinds(
  message: CommMessage,
  people: CommPersonWithHandles[],
  now: Date,
  shelved: boolean,
): RowMarkerKind[] {
  const kinds: RowMarkerKind[] = [];
  if (isReclassifyPending(message)) kinds.push('rerun-pending');
  if (resolvePerson(message.sender_handle, people)?.priority === 'high') kinds.push('priority');
  if (isUnjudged(message)) kinds.push('unjudged');
  if (attachmentNotRead(message)) kinds.push('attachment');
  if (decodeFailed(message)) kinds.push('decode-failed');
  if (expiresSoon(message, now).soon && message.cleared_at === null) kinds.push('expiry');
  if (shelved && isRefused(message)) kinds.push('refused');
  if (shelved && isFiltered(message)) kinds.push('filtered');
  return kinds;
}

/** Row order, so a rollup reads in the same order as the chips on the rows inside it. */
const MARKER_ORDER: readonly RowMarkerKind[] = [
  'rerun-pending',
  'priority',
  'unjudged',
  'attachment',
  'decode-failed',
  'expiry',
  'refused',
  'filtered',
];

/**
 * The union of a shelf conversation's markers, each with how many of its messages carry it — so
 * collapsing a refused or unreadable message into a conversation can't hide that it is there.
 *
 * Two are treated differently. The priority marker is counted once: it describes a sender, and
 * "Priority person · 5" would read as five priority people. The expiry marker does not roll up at
 * all: in any conversation old enough, its oldest message always carries one, so it would sit on
 * most old conversations and say nothing; it stays on the message rows inside, where it says
 * WHICH message is about to go.
 */
export function rollUpMarkers(
  messages: CommMessage[],
  people: CommPersonWithHandles[],
  now: Date,
): { kind: RowMarkerKind; count: number }[] {
  const counts = new Map<RowMarkerKind, number>();
  for (const message of messages) {
    for (const kind of rowMarkerKinds(message, people, now, true)) {
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
  }
  return MARKER_ORDER.flatMap((kind) => {
    const count = counts.get(kind);
    if (count === undefined || kind === 'expiry') return [];
    return [{ kind, count: kind === 'priority' ? 1 : count }];
  });
}
