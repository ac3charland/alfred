'use client';

import * as React from 'react';

import { Badge, type BadgeProperties } from '@/components/atoms/badge';
import { type RowMarkerKind, expiresSoon, rollUpMarkers, rowMarkerKinds } from '@/lib/comms';
import type { CommMessage, CommPersonWithHandles } from '@/lib/types';

/**
 * The chips beside a row — every one of them a way the module can be wrong about it, said out
 * loud on the row's own face.
 *
 * They exist because the alternative to a marked row is an invisible one. A message alfred
 * could not judge, could not read, or refused to judge still has to be distinguishable from a
 * message it judged confidently — otherwise the failure it represents is indistinguishable from
 * ordinary operation, which is the one failure mode this module cannot recover from.
 *
 * All of them are DERIVED. Nothing here is a stored flag, so nothing can go stale.
 *
 * One chip is about the verdict rather than a way it can be wrong: a re-run that is waiting on the
 * Worker. It leads, because it qualifies every other chip — they describe a verdict that is about
 * to be replaced — and it is on the collapsed row so the wait is visible without opening it.
 */

/** How each chip reads and looks, shared by a message's row and a collapsed conversation. */
const MARKER_BADGE: Record<
  Exclude<RowMarkerKind, 'expiry'>,
  { label: string; variant: BadgeProperties['variant'] }
> = {
  'rerun-pending': { label: 'Re-run pending', variant: 'secondary' },
  priority: { label: 'Priority person', variant: 'accent' },
  // "Not judged" rather than "not classified": the row is in the queue because nothing decided
  // it wasn't, and it is treated as owed until it can be read.
  unjudged: { label: 'Unjudged', variant: 'alert' },
  attachment: { label: 'Attachment · not read', variant: 'alert' },
  // A skipped message is a false negative that leaves no trace, so the row that hid it from the
  // classifier says so on its own face.
  'decode-failed': { label: 'Body · not decoded', variant: 'alert' },
  refused: { label: 'Refused', variant: 'destructiveOutline' },
  // Filtered mail carries no verdict and no reason, so it has to stay distinguishable on the
  // shelf from mail the model actually looked at.
  filtered: { label: 'Filtered', variant: 'muted' },
};

function ChipRow({ chips }: { chips: React.ReactNode[] }) {
  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="row-markers">
      {chips}
    </div>
  );
}

function markerChip(kind: Exclude<RowMarkerKind, 'expiry'>, count = 1) {
  const { label, variant } = MARKER_BADGE[kind];
  return (
    <Badge key={kind} variant={variant} className="font-medium">
      {count > 1 ? `${label} · ${String(count)}` : label}
    </Badge>
  );
}

function expiryChip(message: CommMessage, now: Date) {
  const { daysUntilDeletion } = expiresSoon(message, now);
  return (
    <Badge key="expiry" variant="overdue" className="font-medium">
      {daysUntilDeletion <= 0 ? 'Deleted today' : `Deleted in ${String(daysUntilDeletion)} days`}
    </Badge>
  );
}

interface RowMarkersProperties {
  message: CommMessage;
  /** The roster, for the priority chip — the one marker that is about the SENDER. */
  people: CommPersonWithHandles[];
  /** The instant the expiry marker is measured against. */
  now: Date;
  /** Shelf rows carry two more chips; queued rows can never be refused or filtered. */
  shelved?: boolean;
}

export function RowMarkers({ message, people, now, shelved = false }: RowMarkersProperties) {
  const chips = rowMarkerKinds(message, people, now, shelved).map((kind) =>
    kind === 'expiry' ? expiryChip(message, now) : markerChip(kind),
  );
  return <ChipRow chips={chips} />;
}

/** A collapsed conversation's chips, so collapsing a flagged message never hides its flag. */
export function ConversationMarkers({
  messages,
  people,
  now,
}: {
  messages: CommMessage[];
  people: CommPersonWithHandles[];
  now: Date;
}) {
  const chips = rollUpMarkers(messages, people, now).flatMap(({ kind, count }) =>
    // Priority describes the sender, not a message, so counting it would say nothing.
    kind === 'expiry' ? [] : [markerChip(kind, kind === 'priority' ? 1 : count)],
  );
  return <ChipRow chips={chips} />;
}
