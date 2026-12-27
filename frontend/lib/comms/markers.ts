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

/** Every chip a row can carry, in the order it draws them. */
const ROW_MARKER_ORDER = [
  'rerun-pending',
  'priority',
  'unjudged',
  'attachment',
  'decode-failed',
  'expiry',
  'refused',
  'filtered',
] as const;

export type RowMarkerKind = (typeof ROW_MARKER_ORDER)[number];

/**
 * Which chips one message carries. `shelved` adds the two that only a shelf row can have.
 * A re-run that is waiting leads, because it qualifies every chip after it.
 */
export function rowMarkerKinds(
  message: CommMessage,
  people: CommPersonWithHandles[],
  now: Date,
  shelved: boolean,
): RowMarkerKind[] {
  const carried: Record<RowMarkerKind, boolean> = {
    'rerun-pending': isReclassifyPending(message),
    priority: resolvePerson(message.sender_handle, people)?.priority === 'high',
    unjudged: isUnjudged(message),
    attachment: attachmentNotRead(message),
    'decode-failed': decodeFailed(message),
    // The sweep is blanket, so a still-owed row can be deleted while still owed.
    expiry: message.cleared_at === null && expiresSoon(message, now).soon,
    refused: shelved && isRefused(message),
    filtered: shelved && isFiltered(message),
  };
  return ROW_MARKER_ORDER.filter((kind) => carried[kind]);
}

/**
 * The chips a collapsed shelf conversation shows: each one any of its messages carries, with how
 * many do. Priority describes the sender, so it is never counted past one. Expiry is left out —
 * an old enough conversation's first message always has it, so up here it would say nothing about
 * which message is about to go.
 */
export function rollUpMarkers(
  messages: CommMessage[],
  people: CommPersonWithHandles[],
  now: Date,
): { kind: RowMarkerKind; count: number }[] {
  const kinds = messages.flatMap((message) => rowMarkerKinds(message, people, now, true));
  return ROW_MARKER_ORDER.filter((kind) => kind !== 'expiry' && kinds.includes(kind)).map(
    (kind) => ({
      kind,
      count: kind === 'priority' ? 1 : kinds.filter((carried) => carried === kind).length,
    }),
  );
}
