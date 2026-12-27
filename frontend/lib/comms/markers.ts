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

/** The chips a row can wear, listed in the order they are drawn. */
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
 * Which chips one message wears, in drawn order. `people` is the roster, for the one chip that is
 * about the SENDER; `shelved` rows carry two more, since a queued row can never be refused or
 * filtered.
 *
 * The re-run chip leads because it qualifies every other: they describe a verdict that is about to
 * be replaced.
 */
export function rowMarkerKinds(
  message: CommMessage,
  people: CommPersonWithHandles[],
  now: Date,
  shelved: boolean,
): RowMarkerKind[] {
  const wears: [RowMarkerKind, boolean][] = [
    ['rerun-pending', isReclassifyPending(message)],
    ['priority', resolvePerson(message.sender_handle, people)?.priority === 'high'],
    ['unjudged', isUnjudged(message)],
    ['attachment', attachmentNotRead(message)],
    ['decode-failed', decodeFailed(message)],
    // The 60-day sweep is blanket, so a still-owed row can be deleted while still owed. The
    // marker makes that take a week of not looking rather than happening silently.
    ['expiry', expiresSoon(message, now).soon && message.cleared_at === null],
    ['refused', shelved && isRefused(message)],
    ['filtered', shelved && isFiltered(message)],
  ];
  return wears.flatMap(([kind, worn]) => (worn ? [kind] : []));
}

/** A chip a whole conversation can wear, and how many of its messages are behind it. */
export interface RolledUpMarker {
  kind: Exclude<RowMarkerKind, 'expiry'>;
  count: number;
}

/**
 * The chips a collapsed conversation wears: every chip any of its (shelf) messages wears, so
 * collapsing can never hide a refused, filtered or unreadable one.
 *
 * Two exceptions. The priority person chip is never counted — it describes who is writing, not
 * how many messages. The expiry chip does not roll up at all: in an old enough conversation the
 * oldest message always wears one, so it would sit on most of them and say nothing; it stays on
 * the message that is about to go.
 */
export function rollUpMarkers(
  messages: readonly CommMessage[],
  people: CommPersonWithHandles[],
  now: Date,
): RolledUpMarker[] {
  const worn = messages.flatMap((message) => rowMarkerKinds(message, people, now, true));
  // Listed rather than gathered from `worn`, so the order is a row's order however the messages
  // happen to arrive.
  const rolled: Record<RolledUpMarker['kind'], number> = {
    'rerun-pending': 0,
    priority: 0,
    unjudged: 0,
    attachment: 0,
    'decode-failed': 0,
    refused: 0,
    filtered: 0,
  };
  for (const kind of worn) if (kind !== 'expiry') rolled[kind] += 1;
  return (Object.keys(rolled) as RolledUpMarker['kind'][]).flatMap((kind) => {
    const count = rolled[kind];
    if (count === 0) return [];
    return [{ kind, count: kind === 'priority' ? 1 : count }];
  });
}
